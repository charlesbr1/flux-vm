// src/flux/display/indicator.ts — P2 étape 4b : script Flux → def(s) INDICATOR_REGISTRY.
//
// Le branchement chart est le CITOYEN-IDENTIQUE D2 : un script compilé devient une (ou
// plusieurs) entrée(s) registry standard — le host de rendu, le popup de params, la légende,
// le moteur (batch fallback) et les toggles les servent SANS un seul chemin spécial. La
// présentation (mode/échelle/refLines/cssClass) est INFÉRÉE du kind par present.ts (§3.2.6) ;
// les knobs UI sont les nœuds `input` du DAG (contrat knob=ID-de-nœud : la clé cfg `k<id>`
// est l'identité stable du réglage — deux input(14) = deux knobs).
//
// Découpage : UN def par sink présentable (plot/fill/mark/colorBars) — un script
// multi-sinks mixte (ema overlay + rsi pane) devient N indicateurs co-ajoutés, chacun
// citoyen plein. Frontière v1 assumée : les knobs d'un script multi-sinks sont dupliqués
// par def (deux popups) — le panneau script unique est une UI P3, pas un besoin du MVP.
//
// PURETÉ : compute(cols, cfg) est une fonction pure (DAG figé, runDag déterministe, colonnes
// Float32Array FRAÎCHES via toDisplaySinks — le contrat registry). Les defs vivent dans le
// registry du MAIN THREAD seulement : le Worker indicateurs ne les connaît pas (skip
// gracieux) — le flag def.inThread les route vers le moteur sync (même mécanique MF-1 que
// les types session-anchored).

import { parseFlux, presentableParseErrors } from '../lang/parse.ts';
import { lowerProgram } from '../lang/ast.ts';
import type { Stmt, PlotStmt } from '../lang/ast.ts';
import { inferProgram } from '../lang/infer.ts';
import type { Diagnostic } from '../lang/infer.ts';
import { lowerToDag, lengthInputIds, requiredAssets } from '../lang/dag.ts';
import { type CompileTarget, TARGET_BROWSER, implicitLenHi } from '../lang/limits.ts';
import type { Dag, SinkSpec } from '../lang/dag.ts';
import type { ScenePlan } from '../lang/draw.ts'; // P3-T2.c : le plan voyage avec le dag (writer pack, verify provenance)
import { runDag } from '../lang/interp.ts';
import type { BarData, AssetBars } from '../lang/interp.ts';
import { toDisplaySinks } from '../lang/sink-f32.ts';

/** hook scène (P3-T3.c) : appelé à CHAQUE run frais d'un def porteur de scenePlan —
 * colonnes du sink 'feed' au format DISPLAY (f32/u32, zéro-copie, couture sink-f32). */
export type SceneRunHook = (plan: ScenePlan, feeds: ReadonlyArray<Float32Array | Uint32Array>, n: number) => void;
import type { DisplaySink } from '../lang/sink-f32.ts';

import { showForgedLong } from '../lang/show-forged.ts';

import { OP_META, presentationFor, scaleJoin, applyOverride } from '../lang/present.ts';
import type { OpMeta, Presentation, Scale, GlyphStyle } from '../lang/present.ts';
import { semanticColorU32 } from '../lang/color-value.ts';

/** TOUT littéral String du LANGAGE est rejeté au compile s'il porte la classe invisible (infer
 *  `astScan`). Ce filtre-ci couvre trois entrées : les DEUX arguments que l'HÔTE passe à l'API de
 *  compilation, `opts.label` et `opts.id` — hors du langage, donc hors de sa garde — et la branche
 *  `firstPlotLabel`, qui lit du TEXTE SOURCE.
 *  ⚠ LE FILTRE ENVELOPPE LA CHAÎNE `||` ENTIÈRE, ET C'EST PORTEUR, PAS DÉFENSIF. Une version
 *  antérieure affirmait ici « c'est total : mesuré, aucune source compilable ne rend un
 *  `firstPlotLabel` hostile ». C'ÉTAIT FAUX, et la justification trahissait sa propre faiblesse :
 *  elle n'énumérait que les commentaires `//`. Le langage a AUSSI le commentaire de BLOC
 *  `/* … *\/`, qui n'entre PAS dans l'AST — donc `astScan` ne le voit jamais. Et le texte de
 *  N'IMPORTE QUEL commentaire (`//`, `///`, `/* *\/`) écrit À L'INTÉRIEUR de l'expression tracée vit
 *  dans le span de cette expression : mesuré, les trois orthographes font voyager ce texte jusqu'à
 *  `def.label`.
 *  Rétrécir ce filtre aux deux arguments d'hôte laisse donc passer un octet hostile POUR DE VRAI
 *  (le mutant `LBL-hostbelt-narrow` le prouve : ceinture intacte ⇒ U+202E échappé, ceinture
 *  rétrécie ⇒ l'octet brut). Leçon, pour la troisième fois dans ce volet : une non-atteignabilité
 *  se dérive des VOIES D'ENTRÉE — littéral, commentaire de ligne, commentaire de BLOC, doc, API
 *  hôte — jamais d'un échantillon de cas.
 *  ⚠ r28 (revue A) : le texte source a UNE QUATRIÈME voie vers l'affichage — la voix d'un
 *  libellé INTERPOLÉ, recousue avec la TRANCHE DE SOURCE des trous par la table des voix (r27).
 *  Elle porte SA ceinture À SA SOURCE (le site `stmtLbl`), pas ici : ce filtre-ci reste le
 *  gardien des trois entrées du `||`.
 *  ⚠ la borne par défaut de `showForged` (64) est celle d'un MESSAGE DE REJET : l'appliquer ici
 *  couperait en plein mot, sans ellipse, un `opts.label` parfaitement légal — et cette branche
 *  n'est JAMAIS passée par l'ellipse de `firstPlotLabel`, qui est l'alternative du `||`. On
 *  échappe donc SANS borner : la longueur d'un label d'hôte est l'affaire de l'hôte.
 *  (La sûreté du BALISAGE est un problème distinct, traité au PUITS : escapeHtml dans
 *  indicators-host.ts — il faut les deux, `showForged` ne touche ni `<` ni `"`.) */
// ⚠ les blancs sont normalisés AVANT l'échappement, comme sur l'autre bras du `||` : sinon une
// tabulation d'un libellé d'hôte ressortirait en `\\u0009`, l'artefact exact que la normalisation
// de `firstPlotLabel` évite. Les deux bras doivent se comporter pareil.
const safeLabel = (s: string): string => showForgedLong(s.replace(/\s+/g, ' '));

// LE critère unique « texte d'auteur SANS CONTENU ≡ ABSENT », et sa normalisation de blancs
// (`\s` couvre NBSP et FEFF). r23 : la classe « vide ≡ absent » s'était fermée ORTHOGRAPHE PAR
// ORTHOGRAPHE (libellé de mark r21, title r22, voie hôte et liveSeries r23) parce que chaque
// site portait SA copie du prédicat — une asymétrie par correctif. UNE dérivation, TOUS les
// lecteurs (libellé de statement, title, opts.label, noms liveSeries, filtre de voix) : les
// sites s'énumèrent par grep, plus par échantillon.
// ⚠ CONSIGNÉ r26 (revue B) : les mutants des lecteurs (stmt/live/host/empty-voice) ne meurent
// que de leur moitié « vide ≡ absent »+trim — la normalisation INTERNE est déjà redondante
// entre frontières (patron nowsp/crlf) ; un refactor qui remonterait le critère encore en amont
// les basculerait survivants D'UN COUP. Re-classement à prévoir, pas une surprise.
const texteNet = (s: string | null | undefined): string => (s != null ? s.replace(/\s+/g, ' ').trim() : '');

// La VOIX D'AFFICHAGE d'un texte d'auteur : blancs normalisés (une TAB dans un libellé est du
// source parfaitement légal, mais elle voyagerait jusqu'à la légende, où un assainisseur la
// rendrait sous sa forme échappée — un artefact visible sur une entrée valide ; transformation
// AVEC PERTE, confinée au label d'AFFICHAGE : ni la donnée ni le programme ne la voient), puis
// coupe à 48 en unités UTF-16 SANS scinder une paire de substituts (un slice naïf émettrait un
// surrogate isolé — le défaut exact que show-forged.ts documente avoir corrigé).
// ⚠ SERT la voix dérivée (firstPlotLabel) ET la DÉTECTION d'écho de la ré-écriture nue (r22,
// revues A+B) : le suffixe `label · sink.label` portait le BRUT — un TAB traversait, deux
// espaces ou 48+ caractères rouvraient l'écho que la clause compare. Le libellé de STATEMENT,
// lui, n'en prend que la NORMALISATION (jamais la coupe : un label explicite long voyage
// entier — le rejet au compile remplace l'assainissement).
const voixAffichee = (s: string): string => {
  const expr = texteNet(s);
  if (expr.length <= 48) return expr;
  const hi = expr.charCodeAt(44);
  return expr.slice(0, hi >= 0xd800 && hi <= 0xdbff ? 44 : 45) + '…';
};

/** La forme cols du registry (indicators/registry.ts IndicatorCols — close f32, o/h/l f64). */
interface HostCols {
  open: Float64Array;
  high: Float64Array;
  low: Float64Array;
  close: Float32Array | Float64Array;
  volume: Float64Array | null;
  timeAt: ((i: number) => number) | null;
}

export interface FluxIndicatorDef {
  /** clé registry (`flux:<id>` — suffixe `:<n>` au-delà du premier sink présentable). */
  type: string;
  /** l'entrée registry, prête pour `INDICATOR_REGISTRY[type] = def`. */
  def: Record<string, unknown>;
}

/** runner injectable (étape 6) : le service navigateur branche ici le module WASM gaté —
 * rendre les DisplaySinks f32 pour (dag, data, overrides), ou null si aucun module prêt
 * pour cette cfg (l'interpréteur sert alors, et le service peut lancer une compile —
 * l'upgrade est INVISIBLE par I7 : mêmes octets). */
/** `tick` (M2b-2) : l'identité du tick host — l'OBJET cols (stable par bundle, la même
 * clé d'identité que le runCache solo) + son compteur de mutation rev. Un runner de SET
 * partagé s'en sert pour mutualiser UN run entre N membres au même tick : data.close ne
 * peut PAS servir de clé (le contrat host close est un Float32Array ⇒ runFor fabrique une
 * COPIE f64 FRAÎCHE par membre — l'identité dérivée ne matche jamais, finding pass-2).
 * Sans tick : pas de partage (re-run par membre, correct mais non mutualisé). */
export interface WasmRunnerTick {
  rev: number;
  cols: object;
  /** S4 (contrat push+repaint de la flotte) : retire du cache de run partagé l'entrée
   * (cols, rev, cfg) de CE pull — posé par runFor. Le service l'appelle UNE fois, au lot
   * flotte RÉSOLU : le mono mis en cache pendant le vol masquerait sinon le memo flotte
   * pour exactement cette clé (finding HIGH revue S1 passe-1) ; une fois l'entrée retirée,
   * le re-pull du repaint re-traverse runFor → le memo sert. Clé (cols, rev, cfg), PAS une
   * génération : re-appelé à la même révision il re-invalide (sans danger — un pull re-
   * cache, jamais un throw) ; no-op dès que la révision a tourné. */
  drop?: () => void;
}
export type WasmRunner = (dag: Dag, data: BarData, overrides: ReadonlyMap<number, number>, cfgKey: string, tick?: WasmRunnerTick) => DisplaySink[] | null;

/** O1 multi-actifs : hook injectable (patron wasmRunner — le service navigateur branche ici son
 * aligneur). `gen()` = génération des DONNÉES d'actifs (bumpée à chaque règlement de fetch /
 * tf-switch) — elle ENTRE DANS LA CLÉ du cache de run d'un def à actifs : on cache TOUJOURS
 * (un na incomplet est STABLE par frame — une clé jamais résolue ne re-run pas 10k barres à
 * chaque pull) et un règlement invalide par clé NEUVE (le re-run est sémantiquement dû : les
 * données d'actifs ont changé). `alignFor` rend les colonnes PRÉ-ALIGNÉES (asofAlign, contrat
 * moteur §8.5) des clés RÉSOLUES — record null-prototype (clés hostiles `__proto__` inertes),
 * null si aucune. Sans hook : data.assets absent ⇒ na partout (contrat moteur), cache stable. */
export interface AssetsHook {
  gen(): number;
  alignFor(cols: object, time: Float64Array, keys: readonly string[]): Record<string, AssetBars> | null;
}

/** métadonnées exposées par def (étape 6) : ce dont le service a besoin pour compiler le
 * dag, mapper cfg→overrides et bâtir le descripteur live — sans re-parser la source. */
export interface FluxDefMeta {
  dag: Dag;
  inputIds: number[];
  usesTime: boolean;
  sinkIdx: number;
  seriesNames: string[];
  marks: boolean;
  /** #8.4 : le programme contient un live() ABAISSÉ (base-TF passthrough ou own-HTF forming)
   * — affichage NON-REPLAYABLE (la barre/bucket formant peint n'est jamais committé ; l'analyse
   * confirmée, elle, reste replayable). Programme-niveau v1 (per-sink = raffinement). */
  hasLive: boolean;
  /** S11 (§10) : l'index de la colonne CANAL COULEUR dans le sink (`sink.colorIdx`), absent
   * s'il n'y a pas de canal. C'est ce qui permet au stepper REC de lire la couleur PENDANT le
   * replay fenêtré du moteur — la couleur devient une sortie du MÊME calcul que les séries,
   * transportée sans perte par `indicators/color-split.ts`, au lieu d'un run plein séparé. */
  colorIdx?: number;
  /** r28 : la voix du LIBELLÉ du sink, RÉSOLUE au compile (String criblé OU voix d'auteur d'un
   * Interp, ceinturée safeLabel à sa source) — null si le sink n'a pas de libellé à contenu.
   * Portée au méta pour que les lecteurs d'AVAL (liveSeries) lisent LA VALEUR, jamais la
   * recette : le register ne re-parse pas la source (mesuré r28 : la table y était reconstruite
   * à chaque enregistrement, hôte compris, pour ne servir qu'aux sinks live). Pas un champ
   * redondant : la voix d'un Interp n'est PAS dans dag.sinks. */
  stmtVoice: string | null;
}

export type CompileResult =
  | { ok: true; defs: FluxIndicatorDef[]; warnings: Diagnostic[]; skipped: string[]; stats: { runs: number; cacheHits: number }; hasLive: boolean }
  | { ok: false; diagnostics: Diagnostic[] };

const stdPaneHeight = (H: number) => Math.min(80, Math.max(50, H * 0.22)); // même gabarit que les panes natifs

/** opMeta du sink (règle 4 §3.2.6) : le stamp #7 (sink.opNames[i] — nom du builtin appelé
 * DIRECTEMENT) gagne SANS fallback kernel — la catégorie est celle de l'appel : eom garde son
 * méta (ou son absence) même si sa racine est un kernel sma, un futur OP_META.sma n'y fuira
 * jamais. Colonne non stampée : le kernel RACINE (à travers un proj), comme avant. */
function opMetaOf(dag: Dag, sink: SinkSpec, i: number): OpMeta | undefined {
  const nm = sink.opNames?.[i];
  if (nm != null) return OP_META[nm];
  let n = dag.nodes[sink.deps[i]];
  if (n && n.o.op === 'proj') n = dag.nodes[n.deps[0]];
  // gkernel = le MÊME kernel racine en domaine @clock (un rsi@"1h" via def garde ses 30/70)
  return n && (n.o.op === 'kernel' || n.o.op === 'gkernel') ? OP_META[n.o.id] : undefined;
}

/** paneScale host depuis l'échelle D2 (host: fixed | auto-minmax | auto-absmax). */
function paneScaleOf(scale: Scale): { paneScale: string; paneRange?: [number, number] } {
  switch (scale.t) {
    case 'fixed': return { paneScale: 'fixed', paneRange: [scale.lo, scale.hi] };
    case 'sym0': return { paneScale: 'auto-absmax' }; // ± symétrique autour de 0
    default: return { paneScale: 'auto-minmax' }; // around1/signed-auto/zero-max/auto : v1 = fenêtre min/max, la refLine marque le centre
  }
}

/** glyphe authoré (§3.2.6 règle 6) → série host. `histogram` est un type host natif (vol/macd) ;
 * les autres glyphes voyagent en métadonnée `glyphStyle` sur une série line/markers (le host les
 * rend quand il les gère — marks : forme dot, `cross` n'existe pas dans markersPath, d=''). */
function glyphSeries(glyph: GlyphStyle, marks: boolean): { type: string; shape?: string; glyphStyle?: GlyphStyle } {
  const meta = glyph !== 'line' ? { glyphStyle: glyph } : {};
  if (marks) return { type: 'markers', shape: 'dot', ...meta };
  if (glyph === 'histogram') return { type: 'histogram', ...meta };
  return { type: 'line', ...meta };
}

/** Présentation JOINTE d'un sink multi-colonnes (règle 2 : co-tracé même pane ⇒ ⊔ des échelles),
 * PUIS les overrides authorés superposés (§3.2.6 règle 6, applyOverride). Les cosmétiques
 * (glyph/title/width/offset/precision) sont sink-level ; warnScale porte [WarnScale]. */
interface SinkPresentation {
  cols: Presentation[];
  mode: Presentation['mode'];
  scale: Scale;
  refLines: number[];
  glyph: GlyphStyle;
  title: string | null;
  width: number | null;
  offset: number;
  precision: number | null;
  warnScale: boolean;
  /** l'unité JOINTE de l'axe (§4 du plan U-D1) ; null = aucune, ou axe mixte. */
  unit: string | null;
  /** unités incompatibles co-tracées / ⊤quote — le caller émet [WarnUnits] (patron warnScale). */
  unitMixed: boolean;
}
function sinkPresentation(sink: SinkSpec, dag: Dag): SinkPresentation {
  // T2.b : un sink 'feed' alimente le ScenePlan (renderer canvas), JAMAIS un pane/overlay
  // classique — présentation 'none' intégrale (le chemin kinds-vides est total : lead
  // optional-chaîné partout), l'alignement 1:1 presentation[i]↔sinks du writer tient.
  // R23-Z7 : kinds ABSENT (dag forgé) ≡ [] — doctrine R22 « undefined ≡ métadonnée absente »,
  // concordant avec la jambe compile qui l'accepte ; même chemin total que 'feed'.
  const cols = sink.s === 'feed' ? [] : (sink.kinds ?? []).map((k, i) => presentationFor(k, opMetaOf(dag, sink, i)));
  const drawable = cols.filter((p) => p.mode !== 'none');
  const lead = drawable[0] ?? cols[0];
  let scale: Scale = { t: 'none' };
  const refs = new Set<number>();
  // A14 §6 / A9 §6.5 : le JOINT d'unités des colonnes CO-TRACÉES. C'est le seul point où le
  // mixte est détectable côté A14 — `meas[m] ⊔ meas[ft]` droppe le tag (num NU), il n'existe
  // aucun ⊤meas à lire dans un kind : « the warning lives at the PANE, not in the type ».
  // Côté A9 le mixte arrive DÉJÀ par-colonne (⊤quote élargie) — les deux sources se rejoignent
  // ici. Même passe que scale/refLines : zéro itération supplémentaire.
  let unit: string | null = null;
  let unitMixed = false;
  for (const p of drawable) {
    scale = scaleJoin(scale, p.scale);
    for (const r of p.refLines) refs.add(r);
    if (p.unitMixed) unitMixed = true; // source PAR-COLONNE (⊤quote A9)
    else if (p.unit != null) {
      if (unit == null) unit = p.unit;
      else if (unit !== p.unit) unitMixed = true; // source PAR-SINK : deux unités CONCRÈTES sur un axe
    }
  }
  if (unitMixed) unit = null; // l'invariant §1 : aucun symbole honnête pour un axe mixte
  const base: Presentation = {
    mode: drawable.length ? drawable[0].mode : 'none',
    scale, refLines: [...refs].sort((a, b) => a - b),
    cssClass: lead?.cssClass ?? '', dimLabel: lead?.dimLabel ?? null, precision: lead?.precision ?? null,
    a11y: lead?.a11y ?? '', glyph: 'line', title: null, width: null, offset: 0, unit, unitMixed,
  };
  const { pres, warnScale } = applyOverride(base, sink.present);
  return {
    cols, mode: pres.mode, scale: pres.scale, refLines: pres.refLines,
    glyph: pres.glyph, title: pres.title, width: pres.width, offset: pres.offset, precision: pres.precision, warnScale,
    unit: pres.unit, unitMixed: pres.unitMixed,
  };
}

/** bloc de PRÉSENTATION D2 par sink pour le manifeste .fluxpack (étape 7) : la SORTIE du
 * système de kinds voyage (le consommateur rend SANS inférer) — même dérivation que les defs
 * pour les KINDS ; ⚠ pas pour la COMPOSITION d'affichage (exception nommée r25) : l'a11y du
 * pack est la MENEUSE brute et `unitMixed` voyage À CÔTÉ — le consommateur compose (le def,
 * lui, compose sa description en suffixant) ; changer la sortie du pack casserait la
 * byte-identité JCS —
 * (single-source : sinkPresentation + paneScaleOf). */
export interface PackPresentationSink {
  s: string; label: string | null; names: Array<string | null>; mode: string;
  paneScale: string | null; paneRange?: [number, number]; refLines: number[];
  cssClass: string | null; a11y: string | null;
  /** cosmétiques authorés (§3.2.6 règle 6) — OMIS quand par défaut ⇒ un pack sans override est
   * byte-identique (manifeste JCS / golden rebuild inchangés). #8 : `offset` est SIGNÉ. */
  glyph?: GlyphStyle; title?: string; width?: number; offset?: number; precision?: number;
  /** #8 : offsets d'affichage PAR SÉRIE portés par la DÉFINITION (SinkSpec.offsets — ichimoku
   * chikou −disp, senkouA/B +disp ; fractal −2), tronqués aux séries ([0, nSeries)). OMIS quand
   * absents OU quand l'authoré `offset` supplante (sink-level uniforme) — byte-identité. */
  offsets?: number[];
  /** #14b G : index de la colonne CANAL COULEUR par-barre (u32) parmi les colonnes de sortie du
   * sink — absent si pas de canal `{ color: }`. Les `names` décrivent les SÉRIES seules ([0, colorIdx)) ;
   * la couleur est la colonne `colorIdx`, à consommer comme couleur par-barre (jamais une série). */
  colorIdx?: number;
  /** U-D1 : l'UNITÉ de l'axe lue au tag (A14 `meas[u]` §6 / A9 quote §6.5) — le consommateur du
   * pack rend l'étiquette SANS ré-inférer. OMIS quand absente ⇒ un pack non-taggé reste
   * byte-identique (même discipline que les cosmétiques ci-dessus). */
  unit?: string;
  /** U-D1 : axe à unités MIXTES (co-tracé incompatible / ⊤quote) — omis sinon ; jamais avec
   * `unit` (l'invariant `unitMixed ⇒ unit === null`). */
  unitMixed?: true;
}
/** politique de labels du manifeste (décision owner §5, rulings closed-pack) :
 *  - 'authored' (défaut open) : labels/names tels que dérivés — la source est LIVRÉE, rien à cacher ;
 *  - 'neutral' (défaut closed, writer) : les labels sont une COPY D'AUTEUR, jamais dérivés de la
 *    structure — label = alias authoré sinon jeton positionnel `s{i}` ; names (champs de record,
 *    idents de binding = STRUCTURE) → jetons `s{i}.a/b/…`. La présentation FONCTIONNELLE
 *    (mode/paneScale/paneRange/refLines/cssClass/a11y — dérivée des KINDS, pas des noms) et les
 *    cosmétiques authorés (glyph/title/width/offset/precision) voyagent inchangés.
 *  ⚠ lecteurs BRUTS déclarés (r24, revue A) : ce dériveur lit `sink.label`/`pres.title` TELS
 *  QUELS — hors de la dérivation `texteNet` d'affichage, PAR CHOIX : le manifeste est
 *  byte-identique JCS (verify.ts) et AUCUN consommateur d'affichage ne le lit (dérivé : seuls
 *  verify — comparaison JCS — et manifest — forme — le lisent). Conséquence assumée : un alias
 *  authoré VIDE rend `""` en politique 'neutral' — ni « alias » ni « jeton s{i} », la promesse
 *  ci-dessus vaut pour un alias NON VIDE ; on ne normalise pas ici pour ne pas casser JCS. */
export function derivePackPresentation(dag: Dag, labelPolicy: 'authored' | 'neutral' = 'authored'): PackPresentationSink[] {
  const neutral = labelPolicy === 'neutral';
  return dag.sinks.map((sink, si) => {
    const p = sinkPresentation(sink, dag);
    // paneScale pour un pane OU un overlay à ÉCHELLE PROPRE (level/osc forcé overlay ⇒ axe
    // secondaire §3.2.6 règle 6) — un overlay prix (shared-price) reste null (byte-identique).
    const ownAxis = p.mode === 'pane' || (p.mode === 'overlay' && p.scale.t !== 'shared-price' && p.scale.t !== 'none');
    const ps = ownAxis ? paneScaleOf(p.scale) : { paneScale: null as string | null, paneRange: undefined as [number, number] | undefined };
    const lead = p.cols.find((c) => c.mode !== 'none') ?? p.cols[0];
    // #14b G : la colonne canal couleur (colorIdx) N'EST PAS une série — les `names` décrivent
    // les séries [0, nSeries) seules (sinon le manifeste porte une série FANTÔME nulle = la couleur).
    const nSeries = sink.colorIdx ?? sink.names.length;
    // #8 : offsets de DÉFINITION par série — l'authoré `offset` SUPPLANTE (sink-level uniforme,
    // règle 6), Y COMPRIS `offset: 0` explicite (= « sans décalage », l'annulation — revue A :
    // la présence de l'override se lit au RAW sink.present, pres.offset confond 0 et absent).
    const defOffsets = sink.present?.offset === undefined && sink.offsets ? sink.offsets.slice(0, nSeries) : null;
    // neutral : jetons positionnels — a..z puis l'indice nu (aucun sink réel n'a 26 séries ; total)
    const tok = (j: number) => `s${si}.${j < 26 ? String.fromCharCode(97 + j) : String(j)}`;
    return {
      s: sink.s,
      label: neutral ? (sink.label ?? `s${si}`) : sink.label,
      names: neutral ? Array.from({ length: nSeries }, (_, j) => tok(j)) : sink.names.slice(0, nSeries),
      mode: p.mode,
      paneScale: ps.paneScale ?? null, ...(ps.paneRange ? { paneRange: ps.paneRange } : {}),
      refLines: p.refLines, cssClass: lead?.cssClass ?? null, a11y: lead?.a11y ?? null,
      ...(p.glyph !== 'line' ? { glyph: p.glyph } : {}),
      ...(p.title != null ? { title: p.title } : {}),
      ...(p.width != null ? { width: p.width } : {}),
      ...(p.offset ? { offset: p.offset } : {}),
      ...(p.precision != null ? { precision: p.precision } : {}),
      ...(defOffsets ? { offsets: defOffsets } : {}), // #8 : voyage seulement si présent (byte-identique sinon)
      ...(sink.colorIdx != null ? { colorIdx: sink.colorIdx } : {}), // #14b G : la capacité couleur voyage (absent sinon ⇒ byte-identique)
      ...(p.unit != null ? { unit: p.unit } : {}), // U-D1 : l'unité d'axe voyage (absente sinon ⇒ byte-identique)
      ...(p.unitMixed ? { unitMixed: true as const } : {}),
    };
  });
}

/**
 * Compile un script Flux en def(s) registry. Les erreurs (parse/infer/dag) rendent
 * `{ok:false, diagnostics}` — le contrat éditeur (jamais de throw sur du source utilisateur).
 * @param source  le script Flux
 * @param opts.id  l'identité registry (types `flux:<id>`…) — l'appelant la choisit stable
 * @param opts.label  libellé toolbar/légende (défaut : id)
 */
/** source → DAG exécutable, avec le contrat d'erreurs de l'éditeur (jamais de throw sur
 * du source utilisateur) — partagé par compileFluxIndicator ET le worker de compilation
 * navigateur (étape 6 : le worker compile+gate sans construire de defs). */
export function sourceToDag(source: string, target: CompileTarget = TARGET_BROWSER): { ok: true; dag: Dag; maxLen: number; warnings: Diagnostic[]; scenePlan: ScenePlan | null; hasLive: boolean } | { ok: false; diagnostics: Diagnostic[] } {
  // défense en profondeur (pass-1) : la source vient d'une frontière non-typée (worker
  // postMessage, panneau) — un non-string est un diagnostic propre, jamais un throw
  if (typeof source !== 'string') return { ok: false, diagnostics: [{ code: 'ErrParse', severity: 'error', message: '[ErrParse] source non-textuelle', from: 0, to: 0 }] };
  const parsed = parseFlux(source);
  if (parsed.errors.length) {
    return {
      ok: false,
      // b-9 F-3 amendé b-10/b-12 : la présentation anti-cascade PAR-LIGNE, partagée
      // avec l'éditeur (presentableParseErrors — une vérité, deux surfaces ; la
      // zone-statement b-11 est REVERTÉE : elle avalait en silence, b-12 F-1/F-2).
      diagnostics: presentableParseErrors(parsed.errors).map((e) => ({
        code: 'ErrParse', severity: 'error' as const,
        message: e.reason !== undefined ? `[ErrParse] ${e.reason} (ligne ${e.line}, colonne ${e.col})` : `[ErrParse] syntaxe invalide (ligne ${e.line}, colonne ${e.col})`,
        from: e.from, to: e.to,
      })),
    };
  }
  const prog = lowerProgram(source, parsed.tree);
  const inf = inferProgram(prog, target.nMax);
  const errors = inf.diagnostics.filter((d) => d.severity === 'error');
  if (errors.length) return { ok: false, diagnostics: errors };
  const res = lowerToDag(prog, inf, target.nMax);
  const dagErrors = res.diagnostics.filter((d) => d.severity === 'error');
  if (!res.dag || dagErrors.length) {
    // hors-TRANCHE (kernel non porté…) : jamais silencieux. Contrat étape-1 : un unsupported
    // consommé ⇒ dag null pour TOUT le script (conservateur) — donc toujours une ERREUR ici,
    // jamais un warning-à-côté-des-defs.
    const unsupported: Diagnostic[] = res.unsupported.map((u) => ({
      code: 'ErrUnsupported', severity: 'error' as const, message: `[ErrUnsupported] ${u.what}`, from: u.from, to: u.to,
    }));
    const diagnostics = dagErrors.length ? dagErrors : (res.diagnostics.length ? res.diagnostics : unsupported);
    return { ok: false, diagnostics };
  }
  // #8.4 : hasLive (flag PROGRAMME posé au lowering #8.2 — DagResult) voyage vers le badge
  // « ⚠ non-replayable » du panneau de garanties (§10.2) via CompileResult/register.
  return { ok: true, dag: res.dag, maxLen: inf.maxLen, warnings: inf.diagnostics.filter((d) => d.severity !== 'error'), scenePlan: res.scenePlan, hasLive: res.hasLive };
}

/** Le libellé « voix humaine » d'un script : la voix du 1ᵉʳ SINK D'ANALYSE (`plot`/`mark`/
 *  `fill`/`color bars` — r26 : une version disait « 1ᵉʳ plot », faux depuis r20) — pour un
 *  `plot` le texte source de ses expressions au SPAN du parseur (alias resynthétisé, bloc de
 *  style exclu), pour un `mark` libellé sa VALEUR d'auteur (jamais la tranche) · blancs internes
 *  NORMALISÉS (transformation AVEC PERTE, confinée au libellé d'AFFICHAGE) · ellipsé au-delà de
 *  48 unités, sans jamais scinder une paire de substituts · null si la source ne parse pas ou ne
 *  porte AUCUN sink d'analyse. */
export function firstPlotLabel(source: string): string | null {
  // La voix d'AFFICHAGE : la voix ENTIÈRE, élidée à 48 (voixAffichee). L'entière est exposée à
  // part (firstPlotVoix) pour la détection d'écho — r25 : l'écho se juge ENTIER-à-ENTIER,
  // jamais sur deux élisions.
  const v = firstPlotVoix(source);
  return v === null ? null : voixAffichee(v);
}

// La voix ENTIÈRE (nette, JAMAIS tronquée) du premier sink d'analyse. Séparée de l'élision au
// r25 (revue A) : la garde r24 « droite ≤ 48 » de la détection d'écho était INERTE en
// production — la voix dérivée est ≤ 48 AVANT ÉCHAPPEMENT (r26 : safeLabel peut la DÉTENDRE,
// un RLO de commentaire devient \\uXXXX ×6 — « par construction » surgénéralisait), la
// condition dégénérait en la forme r23 (deux élisions comparées) et la collision vivait dès que la voix venait
// d'un AUTRE statement que le lone plottable (`color bars`, filtré de plottable, + `mark`
// libellé : mesuré SANS opts.label — et PRÉ-r23 à l'octet, la généalogie r24 était fausse).
// L'écho se juge sur CETTE voix, entière.
function firstPlotVoix(source: string): string | null {
  const voix = tableDesVoix(source);
  return voix === null ? null : premiereVoix(voix, source);   // parse KO ⇒ pas de « voix » : id machine
}

// Le déballage de la PREMIÈRE voix non vide de la table — séparé de la construction (r27) pour
// que compileFluxIndicator, qui tient déjà SA table, ne re-parse pas la source une seconde fois.
function premiereVoix(voix: ReadonlyArray<{ from: number; to: number; alias: string | null; texte?: string }>, source: string): string | null {
  for (const st of voix) {
    // le span des expressions, PLUS l'alias resynthétisé : `plot zscore(close, 20) as z` garde son
    // `as z` (le nom que l'AUTEUR donne à sa série fait partie de la voix), et un alias est un
    // identifiant — ASCII par le lexer, donc rien de plus à assainir ici.
    // ⚠ le bloc de STYLE reste HORS du libellé (`plot rsi(close, 14) { pane; title: "x" }` ⇒
    // `rsi(close, 14)`) : c'est de la configuration de présentation, pas la voix de l'expression.
    // Mesuré avant de le décider : 0 fichier du parc concerné, 0 test l'assertait.
    const brut = (st.texte ?? source.slice(st.from, st.to)) + (st.alias ? ` as ${st.alias}` : '');
    // normalisation : `texteNet` — la COUPE vit chez l'appelant d'affichage (firstPlotLabel) ;
    // la voix d'ÉCHO reste ENTIÈRE (r25).
    const expr = texteNet(brut);
    if (expr.length === 0) continue;
    return expr;
  }
  // ⚠ RÉSIDU DÉCLARÉ — et c'est la raison d'être de la ceinture `safeLabel` en aval : **TOUT
  // commentaire** écrit À L'INTÉRIEUR de l'expression vit DANS son span, et les TROIS orthographes
  // le font — mesuré : `plot ema(close /* x *\/, 9)`, `plot ema(close, // x<LF> 9)` et
  // `plot ema(close, /// x<LF> 9)` déposent toutes leur texte dans le libellé, y compris sur du
  // source ordinaire (`"ema(close, // moyenne rapide 9)"`).
  // ⚠ une version antérieure de ce résidu ne nommait que le commentaire de BLOC : portée
  // SOUS-ESTIMÉE, c'est-à-dire la faute que ce volet passe ses rounds à extirper, commise sur la
  // déclaration d'un résidu. Le `///` mérite une mention à part : `infer.ts` exempte son texte du
  // crible au motif qu'« un commentaire n'est pas du contenu d'affichage » — depuis ici, il PEUT
  // en devenir un.
  // Le parseur ferme la classe « commentaire de FIN » et « fausse ligne plot », il ne ferme pas
  // « commentaire interne ». La fermer demanderait de RÉ-IMPRIMER l'expression depuis l'AST plutôt
  // que de trancher la source : un pretty-printer, c'est-à-dire un autre volet — et une autre voix
  // que celle que l'auteur a écrite. On le dit au lieu de prétendre la classe close.
  return null;
}

// Le LIBELLÉ (voix d'auteur) du statement dont le span CONTIENT [from, to] — l'entrée de la
// table AVEC `texte` (le libellé d'un mark), au span contenu dans celui du sink ; les spans de
// statements sont disjoints, donc au plus une. BRUT : la normalisation (texteNet) vit chez le
// consommateur d'affichage, jamais ici (une ceinture de plus serait une redondance de plus —
// patron nowsp/crlf, deux mutants re-classés équivalents pour l'avoir appris).
const libelleAuSpan = (voix: ReadonlyArray<{ from: number; to: number; texte?: string }>, from: number, to: number): string | null => {
  for (const v of voix) if (v.texte !== undefined && from <= v.from && v.to <= to) return v.texte;
  return null;
};

// LA TABLE DES VOIX — la passe unique (le parseur, jamais une regex) qui liste, par statement
// d'analyse et dans l'ordre source, le span de sa voix — plus `texte` quand la voix EST une
// chaîne (le libellé d'un mark, String OU Interp, en voix d'AUTEUR). r27 (revue A) : extraite de
// firstPlotVoix pour que les lecteurs du LIBELLÉ (stmtLbl per-def, liveSeries) lisent LA MÊME
// dérivation — `sink.label` (lowering, dag.ts stmtLabel) ne porte PAS la voix d'un libellé
// INTERPOLÉ (String seul, et il sert aussi alert/assert : hors périmètre d'affichage), si bien
// que l'orthographe interpolée retombait sur le jeton machine (« v {close} u · mark 0 ») là où
// l'orthographe String rendait la forme nue.
function tableDesVoix(source: string): Array<{ from: number; to: number; alias: string | null; texte?: string }> | null {
  // ⚠ ON NE RE-LEXE PAS À LA REGEX — ON DEMANDE AU PARSEUR. Trois regexes tenaient ici lieu de
  // lexer : découpe sur `\n`, reconnaissance de `^\s*plot\s+`, strip du commentaire de fin. Elles
  // ont produit exactement les fautes qu'une approximation de lexer produit toujours (mesuré) :
  //   · un commentaire de BLOC devenait le libellé — le strip ne connaît que `//`, et un bloc
  //     n'entre pas dans l'AST, donc `astScan` ne l'avait jamais vu non plus ;
  //   · la découpe `\n` FORGEAIT une ligne `plot` depuis l'intérieur d'un bloc multi-ligne : la
  //     source traçait `ema(close, 9)` et la légende affichait le mot choisi dans le commentaire.
  //     Le `\n` n'est PAS une frontière d'instruction dans un bloc ;
  //   · `plot close /* voir http://exemple.org/doc ...` rendait `close /* voir http:` — le strip
  //     `//` mordait sur l'URL. Du source ORDINAIRE, sans le moindre attaquant : exactement la
  //     famille du piège `xmlns="http://…"` qui avait déjà troué la barrière d'échappement.
  // Le parseur, lui, SAIT ce qu'est un commentaire, une chaîne et une instruction.
  // ÉPROUVÉ ET REJETÉ : stripper les blocs par une 4ᵉ regex — sur `plot series("a/*b").close`, le
  // `/*` d'un LITTÉRAL amorce le strip. Nouvelle faute, même famille.
  // Coût : un parse de plus par compilation d'indicateur — MESURÉ ~0,1 ms/source sur le parc réel
  // (0,097 ms sur 36 fichiers à la mesure d'origine ; 39 fichiers et 0,12 ms au recompte r21 — le
  // parc grandit, l'ordre de grandeur est l'invariant), une fois par ENREGISTREMENT (jamais par
  // frame). Recevoir le programme déjà
  // parsé l'économiserait au prix du couplage de cette fonction au pipeline : pas rentable.
  const { tree, errors } = parseFlux(source);
  if (errors.length) return null;   // une source qui ne parse pas n'a pas de « voix » : id machine
  const prog = lowerProgram(source, tree);
  // ⚠ ON DESCEND DANS `repeat`, ET C'EST PORTEUR. Une première version ne lisait que
  // `prog.stmts` — les statements de PREMIER NIVEAU. Or `repeat n as i { plot … }` est le SEUL
  // conteneur qui héberge légalement un sink d'ANALYSE (`infer.ts` : « une COMPRÉHENSION de
  // statements POLY-PLAN … T2 la dé-roule en n sinks d'ANALYSE »), et c'est la forme du ruban de
  // N moyennes — le script le plus emblématique du langage. Résultat MESURÉ de l'oubli :
  // `repeat 8 as i { plot ema(close, 8·(i+1)) }` rendait `null` ⇒ `def.label` retombait sur
  // « flux:<id> · plot 0 », L'IDENTIFIANT MACHINE, c'est-à-dire exactement le bug que ce repli
  // « voix humaine » existe pour supprimer. Et un `repeat` placé AVANT un plot de premier niveau
  // donnait la voix du second aux defs du premier.
  // ⚠ ÉNUMÉRATION, pas échantillon : `repeat` (imbriqué compris) est le seul porteur — `group`,
  // `on` et `for` autour d'un `plot` sont REFUSÉS (mesuré). Si un conteneur devient porteur un
  // jour, il s'ajoute ICI, et le mutant `LBL-nested-plot` rougit tant qu'on ne l'a pas fait.
  // ⚠ TOUS LES SINKS D'ANALYSE, PAS SEULEMENT `plot`. Le repli ne regardait que `plot`, si bien
  // qu'un script de `mark` ou de `fill` seul retombait sur l'ID MACHINE — mesuré :
  // `mark close > open` ⇒ `def.label = "e2eprobe"`, et c'est la LÉGENDE qui l'affiche
  // (`indicator-legend.ts` : `base = (def && def.label) ? def.label : inst.type` — une
  // TRUTHINESS, pas un `??` : c'est elle qui transforme un label VIDE en ID machine, et une
  // version r21 de cette ligne citait `??`, masquant le bug qu'elle décrivait — r22). ⚠ une version
  // antérieure de cette note citait `paneLabelSvg` comme le peintre — FAUX : ce chemin est gaté
  // `mode === 'pane'` (`visiblePaneInstances` saute tout le reste), or un `mark` est TOUJOURS
  // overlay PAR CONSTRUCTION (`marks ⇒ overlay`, plus bas) ; `paneLabel` ne sert qu'aux defs de
  // PANE (un `plot` non-overlay). La mesure citée ne mesurait pas ce qu'elle prétendait (r21).
  // Pire, `mark close > open "hausse"` rendait « e2eprobe · hausse » : l'auteur écrit sa voix et
  // la machine passe devant.
  // ⚠ la justification qui fermait la question — « scene-only defs never reach the legend
  // anyway » — confondait « sans `plot` » et « scene-only ». Ces defs-là ne sont PAS scene-only :
  // ils portent un `mode` d'affichage et un `paneLabel`. Le test l'encodait aussi, en
  // n'échantillonnant que le cas scene-only : le mode d'échec du volet, commis sur le repli.
  // La VOIX de chaque sink, dans l'ordre où l'auteur l'a écrite :
  //   `plot`       → ses expressions (+ alias)
  //   `mark`       → son LIBELLÉ s'il en a un (c'est littéralement la voix de l'auteur), sinon
  //                  sa condition
  //   `fill`       → ses deux bornes, telles qu'écrites
  //   `color bars` → sa condition
  // `texte` : quand la voix EST une chaîne (le libellé d'un `mark`), on rend sa VALEUR D'AUTEUR
  // (String : `e.value` ; Interp : frags déséchappés + source des trous), jamais la tranche de
  // source — sinon délimiteurs OU échappements voyagent (`"hausse"` guillemets compris,
  // `C:\dossier` affiché antislash DOUBLÉ). La valeur est déjà déséchappée par le lowerer, et
  // criblée par `astScan` comme tout littéral authoré.
  const voix: Array<{ from: number; to: number; alias: string | null; texte?: string }> = [];
  const recolte = (sts: readonly Stmt[]): void => {
    for (const st of sts) {
      if (st.kind === 'Plot') {
        if (st.exprs.length) voix.push({ from: st.exprs[0].from, to: st.exprs[st.exprs.length - 1].to, alias: st.alias });
      } else if (st.kind === 'Mark') {
        const e = st.label ?? st.cond;
        // ⚠ LES DEUX FORMES DE CHAÎNE, et pour chacune la VALEUR D'AUTEUR — jamais la tranche de
        // source. Deux correctifs successifs ont chacun traité une PROPRIÉTÉ au lieu de la
        // CLASSE : le premier ne couvrait que `kind === 'String'` (un libellé INTERPOLÉ ressortait
        // avec ses GUILLEMETS), le second retirait les DÉLIMITEURS de la tranche mais pas les
        // ÉCHAPPEMENTS A12 — `mark c "C:\\dossier {close}"` affichait l'antislash DOUBLÉ (r21).
        // La classe est « traduire la source en voix d'auteur », et l'AST la porte déjà :
        // `e.value` pour un String ; pour un Interp, `frags` (déjà déséchappés par le lowerer,
        // `ast.ts` `unescapeStr`) recousus avec le source des trous — les trous restent visibles
        // (`a{close}b`), c'est la voix que l'auteur a écrite. ⚠ une version antérieure justifiait
        // la tranche par « la valeur n'existe qu'à l'exécution » : FAUX pour les morceaux
        // littéraux, que l'AST porte déséchappés.
        const texte = e.kind === 'String' ? e.value
          : e.kind === 'Interp' ? e.frags.map((f, i) => f + (i < e.exprs.length ? `{${source.slice(e.exprs[i].from, e.exprs[i].to)}}` : '')).join('')
            : undefined;
        // ⚠ un libellé SANS CONTENU (`""`, `" "`, TAB, NBSP…) n'est pas une voix : poussé tel
        // quel, il était JETÉ par le filtre `expr.length === 0` en aval et le def retombait sur
        // l'ID MACHINE — le bug exact que ce repli existe pour supprimer (r21). Vide ⇒ la voix
        // est la CONDITION, comme si le libellé était absent — une seule entrée poussée, la
        // monotonie de `from` (voir PAS DE TRI ci-dessous) tient. Même normalisation que le
        // filtre aval (`\s` couvre NBSP), pour que « vide ici » ≡ « jeté là-bas ».
        const vide = texte !== undefined && texteNet(texte) === '';
        if (vide && st.label) voix.push({ from: st.cond.from, to: st.cond.to, alias: null });
        else voix.push({ from: e.from, to: e.to, alias: null, texte });
      } else if (st.kind === 'Fill') {
        voix.push({ from: st.lo.from, to: st.hi.to, alias: null });
      } else if (st.kind === 'ColorBars') {
        voix.push({ from: st.cond.from, to: st.cond.to, alias: null });
      } else if (st.kind === 'Repeat' && st.body) {
        recolte(st.body.flatMap((it) => (it.tag === 'stmt' ? [it.stmt] : [])));
      }
    }
  };
  recolte(prog.stmts);
  // ⚠ PAS DE TRI. Une version antérieure ajoutait `plots.sort((a, b) => a.from - b.from)` en
  // écrivant qu'il « rend la propriété que le test annonce » — et deux autres textes disaient que
  // sans lui « le plot de premier niveau volait la voix aux defs du repeat ». C'ÉTAIT FAUX :
  // mesuré par CONTRASTE (ligne retirée, rien d'autre), la suite entière reste verte et la jambe
  // « ordre source » passe. Le tri était un NO-OP, présenté comme porteur.
  // La raison est DÉRIVÉE, pas échantillonnée : le lowerer visite les enfants dans l'ordre source
  // (`ast.ts` `program`/`blockItems`), et le corps d'un `Repeat` est lexicalement CONTENU dans son
  // propre span — donc `Repeat.from < (plots du corps).from < (frère suivant).from`. Un parcours
  // préfixe rend déjà un `from` strictement croissant, pour toute imbrication.
  // Ce qui GARDE la propriété, ce n'est donc pas une ligne de tri, c'est la jambe de test
  // « un repeat AVANT un plot top-level » : si le parcours cessait d'être préfixe, elle rougirait.
  return voix;
}

export function compileFluxIndicator(source: string, opts: { id: string; label?: string; wasmRunner?: WasmRunner; onSceneRun?: SceneRunHook; assetsHook?: AssetsHook }): CompileResult {
  const lowered = sourceToDag(source);
  if (!lowered.ok) return lowered;
  const dag = lowered.dag;
  const scenePlan = lowered.scenePlan; // capturé (le narrowing const ne traverse pas la closure runFor)
  // Owner fix (2026-07-20, live-review) — the LEGEND showed the machine id (« e2eprobe »,
  // « flux:abc12 ») whenever the caller passed no explicit label: the old fallback was the
  // REGISTRATION ID. A prior fix guaranteed a label EXISTS but not its VOICE — the root is
  // HERE, the one derivation every consumer (legend row, barcolor suffix, lone-def rewrite)
  // reads. Human fallback = the first `plot` expression's source text — the same voice the
  // native legend speaks (« MACD (12, 26, 9) » ↔ « ema(close, 9) »); the id remains the
  // last resort for scripts with NO analysis sink at all — un script purement SCÈNE (`dot`,
  // `text`, `spawn`…), qui n'installe aucun def et n'atteint donc jamais la légende.
  // ⚠ cette ligne disait « plot-less scripts (scene-only defs never reach the legend anyway) »,
  // en confondant « sans `plot` » et « scene-only ». FAUX : un `mark` ou un `fill` seul installe
  // un def dont le LABEL atteint la LÉGENDE (`indicator-legend.ts`, aucun filtre de mode) — et il
  // y affichait l'ID MACHINE. (Précision r21 : le « donc PEINT via paneLabel » d'une version
  // antérieure était le mauvais mécanisme — `paneLabelSvg` ne peint que le mode `pane`, jamais un
  // `mark`, toujours overlay par construction.) Le repli couvre les quatre sinks d'analyse.
  // `label` alimente def.label / def.description / paneLabel(). Le texte du LANGAGE qui le nourrit
  // est criblé à la racine (infer `astScan` — mesuré : y compris le `title:` metaArg et le défaut
  // String d'un `input()`), mais le crible ne voit QUE L'AST : un commentaire n'en fait pas
  // partie. `safeLabel` garde donc TROIS entrées, pas deux — `opts.label` et `opts.id`, fournis
  // par l'HÔTE hors du langage, ET `firstPlotLabel`, qui tranche du texte SOURCE et dont le span
  // peut contenir un commentaire INTERNE (`//`, `///` ou `/* */`). Aucun appelant interne ne passe `opts.label`
  // aujourd'hui : cette branche-là est une frontière d'API PUBLIQUE, gardée et testée à ce titre.
  // ⚠ NE PAS rétrécir l'enveloppe : le mutant `LBL-hostbelt-narrow` mesure exactement cela, et il
  // est TUÉ — une version antérieure le déclarait « équivalent » sur la foi d'un invariant faux.
  // ⚠ la voie HÔTE partage « vide ≡ absent » (r23) ET la VALEUR NETTE (r24, revues A+B) : le
  // r23 avait reproduit sur cette voie le défaut title qu'il corrigeait — bords/TAB voyageaient
  // (opts.label='  T  ' ⇒ légende « " T " » quand title rendait « T »), et la branche d'écho
  // trimait ce que la composition gardait brut. Une version disait « safeLabel la borne en
  // aval » : FAUX — safeLabel normalise ses blancs INTERNES, il ne trime ni ne borne (« On
  // échappe donc SANS borner » plus haut, mutant LBL-hostlabel-bound). `texteNet` aligne les
  // QUATRE lecteurs d'affichage. ⚠ un opts.label NON-string jette (TypeError via texteNet) :
  // frontière TYPÉE (`label?: string`), le contrat TS fait foi — pas de garde runtime
  // (consigné r24 ; le voisin `source`, lui, a un diagnostic parce qu'il reçoit du contenu).
  const hoteLbl = texteNet(opts.label);
  // ⚠ la voix DÉRIVÉE est calculée UNE fois, ENTIÈRE (firstPlotVoix), l'affichage l'élide —
  // la détection d'écho en aval la compare ENTIÈRE au label explicite (r25 : plus jamais deux
  // élisions). `opts.id` : ATTEINT par safeLabel mais jamais OBSERVÉ — toute source à voix
  // nulle n'installe AUCUN def (aucun sink présentable ; mesuré : alert/assert, x=close, vide
  // et 6 fichiers du corpus compilent avec 0 def), le label est alors calculé et mort.
  // r27 (revue A) : LA table des voix, construite UNE fois AU COMPILE pour tous ses lecteurs
  // (voix dérivée ci-dessous, libellés per-def dans la boucle) — jamais par frame ; le cas hôte
  // la paie aussi : les libellés per-def en ont besoin même quand la voix dérivée ne sert pas.
  // r28 (revue A) : les lecteurs d'AVAL (liveSeries) ne la reconstruisent PLUS — la voix
  // résolue voyage par fluxMeta.stmtVoice ; le register ne parse rien (mesuré r28 : il
  // reconstruisait la table à chaque enregistrement, et trois textes chiffraient le coût à
  // l'envers — le compte de parses par appel se lit au compteur, pas de chiffre écrit ici).
  const voixTable = tableDesVoix(source);
  const voixEntiere = hoteLbl || voixTable === null ? null : premiereVoix(voixTable, source);
  const label = safeLabel(hoteLbl || (voixEntiere === null ? '' : voixAffichee(voixEntiere)) || opts.id);
  // r27 (revue A) : LE prédicat d'écho — l'écho se juge ENTIER-à-ENTIER (r25), et chaque clause
  // qui portait SA copie du prédicat a fini par diverger (patron texteNet). L'historique des
  // formes fausses, chacune MESURÉE : r22 comparait brut-à-élidé (écho hôte raté sur bords/49+) ;
  // r23 comparait DEUX élisions (deux textes distincts partageant leur préfixe net de 45
  // s'égalisaient — le label de l'HÔTE disparaissait de la légende pendant que paneLabel/a11y
  // l'affichaient) ; r24 posait une garde « droite ≤ 48 » INERTE en production (la voix dérivée
  // est ≤ 48 AVANT échappement — safeLabel peut la détendre, r26 — la condition dégénérait en
  // r23), la collision vivant SANS opts.label dès que la voix venait d'un AUTRE statement que le
  // lone plottable ; r26 comparait le libellé ENTIER à `label` ÉLIDÉ (dès 49 unités la
  // composition per-def collait élision+entier du MÊME texte). Écho ⟺ le candidat net est le
  // label lui-même, OU la voix dérivée ENTIÈRE (celle dont `label` est l'élision). La forme nue
  // d'un écho est le libellé EXPLICITE, ENTIER — le seul émetteur d'écho est la clause per-def
  // (r28 : deux textes r27 renvoyaient à « la clause post-boucle », supprimée par le même
  // commit ; la post-boucle survivante ne ré-écrit que le def SANS libellé, en voix ÉLIDÉE).
  // ⚠ L'ÉCHO SE JUGE SUR LA FORME AFFICHÉE — donc sur des textes ÉCHAPPÉS DES DEUX CÔTÉS.
  // CINQ `safeLabel` participent : DEUX vivent dans ce prédicat (①, ③), il en LIT deux autres
  // produits ailleurs (④ `label`, ⑤ la voie table via `stmtLbl`), et un cinquième vit à
  // l'ÉMISSION (②). ⚠ TROIS audits successifs ont sous-compté la MÊME expression — r28 : 2 sur
  // 3 · r29 : 3 sur 4 · r30 : 4 sur 5 — chacun en corrigeant le précédent, la faute
  // « échantillon au lieu d'énumération » que la JSDoc de safeLabel grave, commise trois fois
  // sur son propre audit. Les rôles, chacun re-mesuré par MUTATION ISOLANTE (r31) :
  //   PORTEURS, solidaires — ils alignent l'échappement, chacun sur SA clause :
  //     ③ `safeLabel(voixEntiere)` (clause 2 : la voix entière) — mutant LBL-echo-detente ;
  //     ④ le `safeLabel` de `label` lui-même (l. ~662, clause 1 : voie hôte / voix élidée) —
  //        son rôle d'ÉMISSION a ses mutants (srclabel-raw, hostbelt-narrow) ; sa moitié
  //        PRÉDICAT n'a pas de mutant isolant, et la retirer rouvre le bégaiement sur une
  //        entrée LÉGALE des deux côtés (opts.label portant U+202E vs source qui ÉPELLE
  //        `\u202E`) — mesuré r30. Un refactor qui comparerait `label` AVANT échappement
  //        rouvrirait la classe : c'est la raison d'être de cette énumération.
  //   CEINTURES dominées, mesurées inertes (r29 puis r30), gardées en défense en profondeur
  //   SANS mutant dédié (un mutant à site dominé est le survivant-surprise du prochain
  //   refactor — patron nowsp/crlf) :
  //     ① `safeLabel(brut)` dans `g` — stmtLbl arrive déjà échappé (voie table) ou criblé
  //        (voie String), et `texteNet∘safeLabel` est IDEMPOTENT (mesuré r30 sur 3 953 entrées) ;
  //     ② `safeLabel(stmtLbl)` à l'émission per-def (au site `label: displayTitle ?? …`) — hors
  //        de ce prédicat. (r31 : les renvois se font au JETON, plus au numéro de ligne — chaque
  //        round rallonge ce fichier, et le « l. ~985 » écrit au r30 était déjà faux de 9 lignes
  //        au moment où il s'écrivait, décalé par le bloc de commentaire qui le portait.)
  //     ⑤ `safeLabel(brutTable)` au site `const brutTable = …` / `stmtLbl` — la ceinture de la
  //        voie TABLE, PORTEUSE SANS CONDITION (mutant LBL-interp-belt : sans elle, un U+202E de
  //        commentaire de trou atteint def.label BRUT).
  //  ⚠ LE TREILLIS, mesuré case par case au r32 (grille 2×2×2 sur {①,②,⑤}) — ce n'est pas une
  //  paire, c'est un TRIPLE, et une version r31 le disait en paire :
  //     · prédicat correct        ⟺ ⑤ ∨ ①
  //     · branche ÉCHO échappée   ⟺ ⑤ ∨ ②
  //     · branche COMPOSÉE échappée ⟺ ⑤ SEULE
  //  Donc ⑤ domine ① ET ② (c'est par elle que ② est « inerte », ce que la ligne de ② ne disait
  //  pas), et retirer ⑤ rend les DEUX porteurs — par deux chemins distincts : bégaiement pour ①,
  //  émission brute pour ②. Il n'y a PAS de réciproque : aucun retrait ne « rend » ⑤ porteuse,
  //  elle l'est seule. ⚠ le cas ②+⑤ retirés ensemble rend l'octet nu sans qu'aucune jambe NEUVE
  //  ne rougisse (r33 : deux jambes rougissent bien — les MÊMES que sous ⑤ seule — mais aucune
  //  n'observe le dégât de ② ; une version r32 avait perdu le mot « neuve », qui est ce qui rend
  //  la phrase vraie). Trou de surveillance CONSIGNÉ, pas de mutant : le site est DOMINÉ.
  // La DÉTENTE est le mécanisme commun : safeLabel ALLONGE (un RLO de commentaire devient
  // `\uXXXX`), donc comparer un échappé à un brut fait tomber l'égalité et rend « élidé… ·
  // entier », le bégaiement payé quatre fois.
  const estEcho = (brut: string): boolean => {
    const g = texteNet(safeLabel(brut));
    return g === texteNet(label) || (voixEntiere !== null && g === texteNet(safeLabel(voixEntiere)));
  };
  // O1 : les clés d'actifs du programme — calculées UNE fois à la compile (requiredAssets ≡
  // resolved.assetKeys ≡ meta.assetKeys par l'invariant slice+sort R64) ; [] pour un def mono.
  const assetKeys = requiredAssets(dag);

  // knobs = les nœuds input du DAG (identité = id de nœud ; jamais CSE ⇒ 1 nœud par occurrence).
  const inputs = dag.nodes
    .filter((n) => n.o.op === 'input')
    .map((n) => ({ id: n.id, o: n.o as { op: 'input'; def: number; lo?: number; hi?: number } }));
  const defaults: Record<string, number> = {};
  const params: Record<string, { min: number; max: number; step: number }> = {};
  // P2.5 : le slider DOIT refléter la borne EFFECTIVE du moteur — un knob de LONGUEUR non
  // borné clampe à implicitLenHi(def) (interp/live/wasm) ; offrir 10000 ici serait un slider
  // dont le haut de course ne change plus rien. Un knob-VALEUR garde le défaut UI historique.
  const lenIds = lengthInputIds(dag);
  for (const { id, o } of inputs) {
    const lo = o.lo ?? 1, hi = o.hi ?? (lenIds.has(id) ? implicitLenHi(o.def, o.lo) : 10000);
    // step=1 ⇒ clampParam ARRONDIT (domaine entier) — un input flottant serait silencieusement
    // corrompu (0.5→1, défaut compris). Domaine flottant dès qu'une borne ou le défaut l'est.
    const isInt = Number.isInteger(lo) && Number.isInteger(hi) && Number.isInteger(o.def);
    defaults['k' + id] = o.def;
    params['k' + id] = { min: lo, max: hi, step: isInt ? 1 : 0.01 };
  }

  // src 'time' présent ⇒ compute lira cols.timeAt (sinon colonne na propre).
  const usesTime = dag.nodes.some((n) => n.o.op === 'src' && n.o.name === 'time');

  // CACHE DE RUN PARTAGÉ (étape 6, mémoïsation owner) : runFor est UNE closure partagée
  // par les N defs d'un script multi-sinks — le memo purge la frontière étape-4
  // « run-dupliqué-par-def » : 1 run par (colonnes, révision, cfg) pour N defs, hit ≡
  // recompute par pureté (I7). OPT-IN PAR RÉVISION : actif ssi le host déclare
  // `cols.rev: number` (bumpé à CHAQUE mutation — le moteur chart ET le provider couleur du
  // host (chart/color-cols.ts) le font ; un tick live
  // écrit DANS les vues existantes, l'identité d'objet ne suffit donc jamais) ; sans rev,
  // AUCUN cache (une mutation synchrone entre deux compute est un usage légal). Un échec
  // (RunError d'instanciation) est mémoïsé aussi : même cfg + même révision ⇒ même rejet.
  // O1 (purge streak r1-A) : `agen` = génération des données d'actifs — l'entry est REMPLACÉE
  // à tout changement de (rev, agen), le MIROIR exact du patron alignCache du service. La
  // génération dans la CLÉ (la forme initiale '@ag<gen>') laissait les entrées des générations
  // passées résidentes à (cols, rev) FIXES — le régime nominal du streaming d'actifs (un settle
  // par barre étrangère, rev inchangé) accumulait un DisplaySink[] mort par règlement, sans
  // borne. Ici : invalidation GROUPÉE O(1) au settle (les données d'actifs ont changé pour
  // TOUTES les cfg), l'ancienne byCfg part au GC. Defs mono : agen figé 0, entry inchangée.
  const runCache = new WeakMap<object, { rev: number; agen: number; byCfg: Map<string, DisplaySink[] | null> }>();
  const stats = { runs: 0, cacheHits: 0 };
  const cfgKeyOf = (cfg: Record<string, number>): string =>
    inputs.map(({ id }) => {
      const v = cfg && cfg['k' + id];
      return typeof v === 'number' && Number.isFinite(v) ? String(v) : '';
    }).join(',');

  /** le RUN partagé d'un compute : colonnes f64 hôte → wasmRunner (module gaté) OU runDag
   * (interpréteur) → DisplaySinks f32 (couture Q3) — mêmes octets par I7, memoïsé. */
  function runFor(cols: HostCols, cfg: Record<string, number>): DisplaySink[] | null {
    const key = cfgKeyOf(cfg);
    // O1 : la génération des données d'actifs invalide l'ENTRY (remplacement au settle —
    // cache-toujours par frame, jamais de croissance : cf. le commentaire de runCache).
    const agen = assetKeys.length && opts.assetsHook ? opts.assetsHook.gen() : 0;
    const rev = (cols as { rev?: unknown }).rev;
    const cacheable = typeof rev === 'number';
    let entry = cacheable ? runCache.get(cols) : undefined;
    if (cacheable) {
      if (entry === undefined || entry.rev !== rev || entry.agen !== agen) {
        entry = { rev: rev as number, agen, byCfg: new Map() };
        runCache.set(cols, entry);
      } else {
        const hit = entry.byCfg.get(key);
        if (hit !== undefined) { stats.cacheHits++; return hit; }
      }
    }
    stats.runs++;
    const n = cols.close.length;
    const close = cols.close instanceof Float64Array ? cols.close : (() => { const c = new Float64Array(n); c.set(cols.close); return c; })();
    // `data` est une fonction PURE de cols — JAMAIS du def courant (revue S4 passe-4, MED) :
    // un runner de SET mutualise UN run du module MERGÉ par tick avec le data du PREMIER
    // pull ; si `time` dépendait du usesTime PAR-DEF, un membre non-time pullé en premier
    // servirait time=0 aux membres time-using du set (corruption silencieuse, ordre-
    // dépendante). timeAt présent ⇒ les vrais temps pour tous (un dag non-time ne lit
    // jamais la colonne — octets solo inchangés) ; absent ⇒ na (trous propres, jamais un
    // faux 0). fluxMeta.usesTime reste la déclaration du BESOIN du script (surface méta).
    let time: Float64Array;
    if (cols.timeAt) {
      time = new Float64Array(n);
      for (let i = 0; i < n; i++) time[i] = cols.timeAt(i);
    } else {
      time = new Float64Array(n).fill(NaN);
    }
    const volume = cols.volume ?? new Float64Array(n).fill(NaN); // pas de volume = na (même sémantique que les trous)
    const overrides = new Map<number, number>();
    for (const { id } of inputs) {
      const v = cfg && cfg['k' + id];
      if (typeof v === 'number' && Number.isFinite(v)) overrides.set(id, v);
    }
    const data: BarData = { time, open: cols.open, high: cols.high, low: cols.low, close, volume };
    // O1 : colonnes d'actifs PRÉ-ALIGNÉES (contrat moteur « l'hôte fetch + aligne », §8.5) —
    // posées AVANT les deux voies (wasmRunner ET runDag reçoivent le MÊME data : l'upgrade
    // interp→wasm reste INVISIBLE par I7, actifs compris). Clés non résolues absentes = na.
    if (assetKeys.length && opts.assetsHook) {
      const rec = opts.assetsHook.alignFor(cols, time, assetKeys);
      if (rec) data.assets = rec;
    }
    // tick.drop (S4) : la clé d'invalidation CHIRURGICALE de ce pull — retire (cols, rev, cfg)
    // du memo, rien d'autre. La garde `e.rev === rev && e.agen === agen` rend un drop TARDIF
    // inoffensif : si la révision OU la génération d'actifs a tourné, l'entry visée a déjà été
    // remplacée — sans la garde agen (O1), un drop post-settle supprimerait l'entrée FRAÎCHE de
    // la nouvelle entry (même cfg, clé nue). La closure retient cols au plus la durée d'un lot
    // flotte (le service ne conserve les drops que du lot en vol).
    const tick = cacheable
      ? {
          rev: rev as number,
          cols: cols as object,
          drop: () => {
            const e = runCache.get(cols);
            if (e && e.rev === rev && e.agen === agen) e.byCfg.delete(key);
          },
        }
      : undefined;
    let ds = opts.wasmRunner ? opts.wasmRunner(dag, data, overrides, key, tick) : null;
    if (ds === null) {
      const run = runDag(dag, data, overrides);
      ds = run.ok ? toDisplaySinks(run) : null; // RunError (instanciation) → colonnes na, jamais un throw
    }
    if (cacheable && entry) entry.byCfg.set(key, ds);
    // P3-T3.c — LE hook scène : un def à scenePlan nourrit l'overlay au moment où les
    // colonnes existent (les DEUX chemins convergent sur ds — le wasm ne surface jamais
    // le f64 ici, et le PAINT consomme f32/u32 par doctrine sink-f32 [I6] ; le f64
    // maître reste l'artefact d'ORACLE des tests). Un HIT de memo saute le hook par
    // placement (early-return) : mêmes (cols, rev, cfg) ⇒ l'overlay est déjà à jour.
    // TOTAL : le hook ne casse jamais un render (erreur avalée, dégradé = pas d'overlay).
    if (ds && scenePlan && opts.onSceneRun) {
      const fs = ds.find((k) => k.s === 'feed');
      try { opts.onSceneRun(scenePlan, fs ? fs.columns : [], n); } catch { /* overlay dégradé, jamais le chart */ }
    }
    return ds;
  }

  const defs: FluxIndicatorDef[] = [];
  const skipped: string[] = [];
  const overrideWarnings: Diagnostic[] = []; // [WarnScale] émis à l'abaissement (§3.2.6 règle 6)
  let loneAlias: string | null = null; // le label explicite (`as` du sink) du dernier def poussé, en VOIX D'AFFICHAGE (lu si UN SEUL survit)
  let loneTitle: string | null = null; // le `title:` authoré du dernier def poussé — suivi À PART (r22 : absorbé dans loneAlias, la clause d'écho l'écrasait)
  const presentable = dag.sinks
    .map((sink, sinkIdx) => ({ sink, sinkIdx }))
    .filter(({ sink }) => sink.s === 'plot' || sink.s === 'fill' || sink.s === 'mark' || sink.s === 'colorBars');
  for (const { sink, sinkIdx } of presentable) {
    const pres = sinkPresentation(sink, dag);
    if (pres.warnScale) overrideWarnings.push({ code: 'WarnScale', severity: 'warning', message: '[WarnScale] scale: shared force une série non-prix sur l’axe des prix — probablement invisible (préférer un pane, ou scale: own)', from: sink.from, to: sink.to });
    // U-D1 (units §6 / display §6.5 pt 3) : l'avertissement « unités mixtes » vit au PANE, jamais
    // dans le type — un `⊔` de tags droppe l'annotation (num nu), il n'existe aucun ⊤meas à lire.
    // Avertissement de PRÉSENTATION : le langage, lui, autorise le co-tracé en silence.
    // r26 (revue A) : le libellé couvre les DEUX sources d'unitMixed — « co-tracées » était faux
    // sur la ⊤-composante A9 (UNE colonne), la même orthographe que la description corrigée r25.
    // r27 (revue A) : les CONSEILS retirés — « convertir via toUnit » était INAPPLICABLE sur les
    // deux sources A9 (toUnit convertit une MESURE A14, refus mesuré au compile), et `unitMixed`
    // est un booléen : pas de conseil par-cas sans plomberie neuve. Le warning dit MOT POUR MOT
    // ce que dit la description (patron « supprimer plutôt que réviser »).
    if (pres.unitMixed) overrideWarnings.push({ code: 'WarnUnits', severity: 'warning', message: '[WarnUnits] unités d’axe mixtes ou indéterminées — l’échelle n’affiche pas de symbole', from: sink.from, to: sink.to });
    // colorBars : recoloration de BOUGIES par-barre (§14b) — HOISTÉ au-dessus du skip `none`
    // (une colonne color a mode 'none', un dir mode 'colorbars' : aucun n'est une série traçable,
    // mais tous colorent les barres). Def porte-couleur `mode:'barcolor'` : ni overlay ni pane,
    // le host de RENDU DES BOUGIES le consomme (barColors), jamais les boucles de séries.
    if (sink.s === 'colorBars') {
      const type = defs.length === 0 ? `flux:${opts.id}` : `flux:${opts.id}:${defs.length}`;
      const barColorKind = sink.kinds[0]?.k === 'color' ? 'color' : sink.kinds[0]?.k === 'dir' ? 'dir' : 'signal';
      const def: Record<string, unknown> = {
        id: type,
        label: sink.label ? `${label} · ${sink.label}` : `${label} · couleur des barres`, // `label` est déjà filtré. Branche vraie MORTE (colorBars porte toujours label:null — dag.ts, site unique) : ternaire PRÉ-EXISTANT, laissé tel quel (le retirer est un nettoyage hors périmètre) ; aucun filtre spéculatif ajouté
        category: 'flux',
        mode: 'barcolor', // ni overlay ni pane → les boucles de séries du host l'ignorent (pas de mis-draw)
        defaults: { ...defaults },
        params: { ...params },
        series: [], // aucune série TRACÉE : la couleur pilote le corps des bougies, pas une ligne
        compute: () => ({}), // le moteur appelle compute sur TOUTE instance ; barcolor n'a pas de série → {} (la couleur passe par barColors)
        inThread: true,
        barColorKind, // 'color' = u32 RGBA explicite ; 'dir'/'signal' = le host mappe vers thème/CVD
        paneLabel: (cfg: Record<string, number>) => {
          const ks = inputs.map(({ id }) => cfg['k' + id]).filter((v) => v !== undefined);
          return ks.length ? `${label} (${ks.join(', ')})` : label;
        },
        /** la couleur par-barre en u32 RGBA 0xRRGGBBAA (na→0 = transparent), colonne FRAÎCHE. Le
         * kind color voyage tel quel ; dir/signal sont mappés vers les constantes sémantiques
         * ÉPINGLÉES (le host pourra remapper thème/CVD — la décision par-barre reste déterministe). */
        barColors(cols: HostCols, cfg: Record<string, number>): Uint32Array {
          const n = cols.close.length;
          const ds = runFor(cols, cfg);
          if (!ds) return new Uint32Array(n); // run en erreur → tout transparent (jamais un crash)
          const col = ds[sinkIdx].columns[0];
          if (barColorKind === 'color') return col instanceof Uint32Array ? col.slice() : Uint32Array.from(col);
          const out = new Uint32Array(n); // dir/signal → u32 sémantique (fonction pure testée)
          for (let i = 0; i < n; i++) out[i] = semanticColorU32(col[i], barColorKind);
          return out;
        },
        fluxMeta: { dag, inputIds: inputs.map(({ id }) => id), usesTime, sinkIdx, seriesNames: [], marks: false, hasLive: lowered.hasLive, stmtVoice: null } satisfies FluxDefMeta,
      };
      defs.push({ type, def }); // barcolor : auxiliaire, ne participe PAS au label nu du def solitaire
      continue;
    }
    if (pres.mode === 'none') { skipped.push(`sink ${sinkIdx} (${sink.s}) : aucune colonne présentable`); continue; }
    // un `dir` HORS `color bars:` (ex. `mark st.dir`) : un dir n'a pas de géométrie propre —
    // son SEUL canal de présentation est la recoloration des bougies (§3.2.3 [ColorBars]).
    // S10.2 — le message disait « coloration hors colorBars non rendue », ce qui est devenu
    // FAUX : la coloration EST rendue hors colorBars (marks, bande, ligne, histogramme). Et sur
    // un `mark <dir> { color: … }` — où l'auteur a posé une couleur EXPLICITE — il laissait
    // croire que c'était SON canal qui avait été jeté, alors que c'est le sink entier, pour une
    // raison sans rapport. Écrire ce qui EST : c'est le sink qui n'a pas de forme à dessiner.
    if (pres.mode === 'colorbars') { skipped.push(`sink ${sinkIdx} (${sink.s}) : un « dir » n'a pas de forme à dessiner — son seul canal est « color bars: » (v1)`); continue; }
    const type = defs.length === 0 ? `flux:${opts.id}` : `flux:${opts.id}:${defs.length}`;
    const projName = (dep: number): string | null => {
      const nd = dag.nodes[dep];
      return nd && nd.o.op === 'proj' ? nd.o.field : null;
    };
    // #14b sorte G : un sink plot peut porter une colonne CANAL COULEUR (u32) à `sink.colorIdx`,
    // APPENDUE après les séries — ce n'est PAS une série tracée (le host la consomme via
    // def.perBarColor). Les colonnes [0, nSeries) sont les séries ; colorIdx = la couleur par-barre.
    const colorIdx = sink.colorIdx;
    const nSeries = colorIdx ?? sink.deps.length;
    const rawNames = sink.deps.slice(0, nSeries).map((dep, j) => sink.names[j] || projName(dep) || (nSeries === 1 ? 'v' : 'v' + j));
    // dédup : deux projections de MÊME nom dans un plot composé (bb(20).upper, bb(50).upper)
    // écraseraient la même clé de out{}/band — suffixer les répétitions par leur index de colonne.
    const seen = new Set<string>();
    const seriesNames = rawNames.map((nm, j) => {
      const u = seen.has(nm) ? `${nm}#${j}` : nm;
      seen.add(u);
      return u;
    });
    const overlay = pres.mode === 'overlay';
    const marks = pres.mode === 'marks' || sink.s === 'mark';
    // ⚠ un `title:` SANS CONTENU (`""`, blancs) est ABSENT (r22, revue A) : `''` n'est pas
    // nullish, donc il traversait le `??` de def.label, et la TRUTHINESS de la légende
    // (`(def && def.label) ? … : inst.type`) retombait sur l'ID MACHINE — la classe « vide ≡
    // absent » que le r21 venait de fermer sur le libellé de `mark`, rouverte par l'orthographe
    // voisine. r23 (revue A) : la VALEUR retenue est la forme NETTE, plus le brut — le r22
    // partageait le critère de vide mais laissait TAB/bords voyager jusqu'au label, au paneLabel
    // et au descripteur a11y (seule orthographe non normalisée). Jamais tronquée : le contrat
    // « un label explicite long voyage entier » vaut aussi pour le title.
    const titreNet = texteNet(pres.title);
    const displayTitle = titreNet !== '' ? titreNet : undefined; // override `title` : supplante le label composé + le paneLabel
    // U-D1.c : l'unité d'axe devient VISIBLE au LABEL DU PANE — la surface que §6.5 pt 1 nomme
    // (« axis/legend labeling reads the tag », units §6). Le suffixe est calculé UNE FOIS à la
    // construction du def (l'unité est constante pour sa vie) : le rendu par frame ne fait qu'une
    // concaténation, et la chaîne VIDE rend un résultat byte-identique pour tout indicateur
    // non-taggé — les ~40 defs natifs et le corpus flux existant ne bougent pas d'un octet.
    // L'unité ne suffixe PAS les graduations de l'échelle : la gouttière fait 8 px et les
    // incumbents (TradingView/Bloomberg) la nomment UNE fois ⇒ goldens d'axe intacts.
    const unitSuffix = pres.unit ? ` · ${pres.unit}` : pres.unitMixed ? ' · unités mixtes' : '';
    // glyphe (§3.2.6 règle 6) + largeur authorée, sink-level ; dot = la seule forme point host.
    const glyphS = glyphSeries(pres.glyph, marks);
    // #8 : offset de DÉFINITION par série (SinkSpec.offsets → sd.xShiftConst, consommé par le host
    // overlay lignes+markers). L'authoré `offset` SUPPLANTE (def.offset sink-level, uniforme —
    // même précédence que le manifeste pack), Y COMPRIS `offset: 0` explicite (= annulation, revue A ;
    // présence lue au RAW sink.present — pres.offset confond 0 et absent). Émis sur les OVERLAYS
    // seulement (v1) : les séries de PANE n'ont aucun producteur d'offset-def — frontière nommée.
    const defOffsets = sink.present?.offset === undefined && sink.offsets ? sink.offsets : null;
    const series = seriesNames.map((name, j) => ({
      name, ...glyphS, cssClass: pres.cols[j].cssClass, ...(pres.width != null ? { width: pres.width } : {}),
      ...(defOffsets?.[j] ? { xShiftConst: defOffsets[j] } : {}),
      ...(sink.live ? { live: true } : {}), // T7-PSL : la série d'un sink LIVE (formant) — badge par série (absent = replayable)
    }));
    // ⚠ le libellé de STATEMENT est NORMALISÉ comme l'autre bras (r22, revues A+B) : un
    // `sink.label` VIDE/blanc est ABSENT — `""` produisait « voix · mark 0 », le jeton
    // POSITIONNEL MACHINE sur un def unique, exactement ce que la ré-écriture nue interdit — et
    // un TAB brut voyageait jusqu'à la légende (la doctrine de normalisation ne couvrait qu'un
    // bras). « vide ici » ≡ « absent partout ». JAMAIS TRONQUÉ, lui : le contrat « un label
    // explicite LONG et légal voyage ENTIER » tient (le rejet au compile remplace
    // l'assainissement) — seule la VOIX DÉRIVÉE (firstPlotLabel) s'élide à 48.
    // r27 (revue A) : le libellé INTERPOLÉ parle aussi — `sink.label` (lowering) est null pour
    // un Interp, et la composition retombait sur le jeton machine (« v {close} u · mark 0 »)
    // quand l'orthographe String rendait la forme nue. La voix du libellé vient de LA table
    // (même dérivation que firstPlotVoix). `?? ''` : un libellé String VIDE ('' n'est pas null)
    // reste « vide ≡ absent » via texteNet…|| null, inchangé.
    // ⚠ r28 (revue A, MOY) : la voie TABLE porte la ceinture safeLabel, et elle est PORTEUSE —
    // le `texte` d'un Interp recoud la TRANCHE DE SOURCE des trous, que le crible ne voit
    // JAMAIS (AST seul : un commentaire de bloc dans un trou vit dans son span) ; mesuré, un
    // U+202E y voyageait BRUT jusqu'à def.label composé et liveSeries — la classe que safeLabel
    // existe pour fermer, rouverte par le lecteur neuf r27. `sink.label`, lui, est CRIBLÉ au
    // compile : sa branche reste nue. stmtLbl est donc SÛR par construction, quelle que soit la
    // branche — les émissions d'aval n'ont plus d'asymétrie à défendre.
    const brutTable = voixTable === null ? null : libelleAuSpan(voixTable, sink.from, sink.to);
    const stmtLbl = texteNet(sink.label ?? (brutTable === null ? null : safeLabel(brutTable)) ?? '') || null;
    const def: Record<string, unknown> = {
      id: type,
      // r26 (revue A) : la suppression d'ÉCHO vaut PAR-DEF, plus seulement pour le def unique —
      // `mark "hausse"` + `plot ema` composait « hausse · hausse ». r27 (revue A) : et elle se
      // juge ENTIER-à-ENTIER par LE prédicat partagé (estEcho) — la forme r26 comparait le
      // libellé ENTIER à `label` ÉLIDÉ : dès 49 unités l'égalité tombait par la troncature seule
      // et la composition collait élision+entier du MÊME texte, pendant que pane/description
      // n'affichaient que l'élision. L'émission d'un écho est le libellé EXPLICITE, ENTIER —
      // CE site est le seul émetteur d'écho (r28 : le renvoi r27 « comme la clause post-boucle »
      // visait un bras supprimé par le même commit). RÉSIDU DÉCLARÉ : deux sinks au MÊME libellé
      // rendent deux lignes IDENTIQUES — le choix de l'auteur, un jeton positionnel machine
      // serait pire (doctrine r22).
      label: displayTitle ?? (stmtLbl !== null && estEcho(stmtLbl) ? safeLabel(stmtLbl) : `${label} · ${stmtLbl || sink.s + ' ' + sinkIdx}`), // les DEUX branches émettent stmtLbl, SÛR par construction (String criblé au compile ; voie table ceinturée à sa source, r28) — le safeLabel de la branche écho est une ceinture, mesurée inerte (r28), gardée en défense en profondeur
      category: 'flux',
      // le descripteur a11y D2 : inféré du kind (§4.3), seuils inclus quand il y en a.
      // ⚠ unités MIXTES (r24, revue A) : il lit la MÊME décision que le paneLabel — l'a11y de la
      // colonne meneuse nommait UNE unité (« mesure en km ») d'un axe que `unitMixed` venait de
      // déclarer sans symbole honnête : le lecteur d'écran contredisait le pane.
      // ⚠ r25 (revue A) : la phrase unités s'AJOUTE, elle ne remplace plus — `unitMixed` a DEUX
      // sources (co-tracé réel ET ⊤-composante A9 sur une SEULE colonne), « co-tracées » était
      // FAUX sur la seconde, et le remplacement EFFAÇAIT une a11y vraie (« série de prix… », qui
      // ne nommait aucune unité). Patron du paneLabel : suffixe, jamais écrasement.
      description: `Indicateur Flux « ${displayTitle ?? label} » — ${pres.cols.find((c) => c.mode !== 'none')?.a11y || 'présentation inférée du kind'}${pres.unitMixed ? ' ; unités d’axe mixtes ou indéterminées — l’échelle n’affiche pas de symbole' : ''}${!overlay && !marks && pres.refLines.length ? ` ; seuils ${pres.refLines.join(', ')}` : ''}.`,
      mode: overlay || marks ? 'overlay' : 'pane',
      defaults: { ...defaults },
      params: { ...params },
      series,
      inThread: true, // le Worker ne connaît pas ce def (main-thread only) → moteur sync
      paneLabel: (cfg: Record<string, number>) => {
        const ks = inputs.map(({ id }) => cfg['k' + id]).filter((v) => v !== undefined);
        const base = displayTitle ?? label;
        return (ks.length ? `${base} (${ks.join(', ')})` : base) + unitSuffix;
      },
      compute(cols: HostCols, cfg: Record<string, number>) {
        const ds = runFor(cols, cfg);
        const out: Record<string, Float32Array | Uint32Array> = {}; // u32 = canal couleur (§14b)
        if (!ds) { // run en erreur → séries na FRAÎCHES (total : le rendu montre du vide, pas un crash)
          for (const nm of seriesNames) out[nm] = new Float32Array(cols.close.length).fill(NaN);
          return out;
        }
        // COPIE à l'extraction : le contrat registry exige des colonnes FRAÎCHES à chaque
        // compute (le mip du host est clé par identité de tableau) — le RUN est partagé
        // (memo), jamais les instances de colonnes
        // #14b G : seules les colonnes SÉRIES (< nSeries) sont tracées ; la colonne canal couleur
        // (colorIdx) est consommée par le host via def.perBarColor, jamais renvoyée comme série.
        for (let j = 0; j < nSeries; j++) out[seriesNames[j]] = ds[sinkIdx].columns[j].slice();
        return out;
      },
    };
    if (!overlay && !marks) {
      const { paneScale, paneRange } = paneScaleOf(pres.scale);
      def.paneHeight = stdPaneHeight;
      def.paneGap = 14;
      def.paneScale = paneScale;
      if (paneRange) def.paneRange = paneRange;
      def.refLines = pres.refLines.map((v) => ({ value: v, cssClass: 'pane-band' }));
    } else if (overlay && pres.refLines.length) {
      // guides authorées sur un overlay = lignes de référence sur la chart prix (host les rend s'il gère les refLines d'overlay)
      def.refLines = pres.refLines.map((v) => ({ value: v, cssClass: 'pane-band' }));
    }
    // cosmétiques authorés passthrough (§3.2.6 règle 6) : offset (barres, causal) / precision
    // (décimales de formatage, comble aussi A11 decimal jamais consommé jusqu'ici).
    if (pres.offset) def.offset = pres.offset;
    if (pres.precision != null) def.precision = pres.precision;
    // U-D1 : l'unité d'axe LUE au tag voyage sur le def (l'hôte l'étiquette sans ré-inférer).
    // ABSENTE quand il n'y en a pas ⇒ tout def existant reste byte-identique (I7).
    if (pres.unit != null) def.unit = pres.unit;
    if (pres.unitMixed) def.unitMixed = true;
    // S10.2 : le prédicat porte sur les SÉRIES (`nSeries`), pas sur `deps.length` — un fill à
    // canal `{ color: }` (§10) a TROIS deps pour deux bornes, et le test brut aurait fait
    // disparaître la bande sans un mot. `nSeries = colorIdx ?? deps.length` existe précisément
    // pour ça (une colonne couleur n'est jamais une série).
    if (sink.s === 'fill' && nSeries === 2) {
      def.band = { upper: seriesNames[0], lower: seriesNames[1], cssClass: 'flux-fill' };
    }
    // métadonnées étape-6 (service navigateur) : compiler le dag, mapper cfg→overrides,
    // bâtir def.live — sans re-parser la source
    // #14b sorte G : le host colore la série par-barre via cette méthode — MÊME patron que
    // def.barColors des bougies (colonne u32 PLEINE indexée par barre, na→0 transparent ; HORS
    // du moteur/ECOLS car un u32 ne round-trip pas en f32). Le RUN est mémoïsé (runFor) ⇒ partagé
    // avec compute(). Pas de bail live : applyLiveBar ne touche pas les séries d'indicateurs
    // (elles se rafraîchissent au full render, couleur+géométrie ensemble — contrairement aux
    // bougies).
    // S10.2 (§10) : plus de frontière par MODE. Le canal sort du plot — il rend en PANE
    // (histogramme/ligne), en OVERLAY (série prix), sur les MARQUEURS (les points, ex. sar-dots
    // — l'ancien skip v1) et sur la BANDE d'un `fill`. Un seul contrat pour l'hôte : « voici la
    // couleur de chaque barre », et c'est le rendu qui sait quoi en faire.
    if (colorIdx != null) {
      def.perBarColor = (cols: HostCols, cfg: Record<string, number>): Uint32Array => {
        const n = cols.close.length;
        const ds = runFor(cols, cfg);
        if (!ds) return new Uint32Array(n); // run en erreur → tout transparent (jamais un crash)
        const col = ds[sinkIdx].columns[colorIdx];
        return col instanceof Uint32Array ? col.slice() : Uint32Array.from(col); // u32 (kind color) ; from = filet défensif
      };
    }
    def.fluxMeta = {
      dag, inputIds: inputs.map(({ id }) => id), usesTime, sinkIdx, seriesNames, marks,
      stmtVoice: stmtLbl, // r28 : la voix du libellé, résolue et SÛRE — liveSeries lit CETTE valeur
      hasLive: lowered.hasLive, // #8.4 : fil du badge non-replayable (§10.2)
      // S11 : ABSENT quand il n'y a pas de canal ⇒ `def.live.outputs` inchangé, stepper
      // inchangé, colonnes du moteur inchangées — un def sans couleur ne bouge pas d'un octet.
      ...(colorIdx != null ? { colorIdx } : {}),
    } satisfies FluxDefMeta;
    defs.push({ type, def });
    loneAlias = stmtLbl; // le libellé du sink, NORMALISÉ (blancs), PAS tronqué — lu post-boucle pour UNE décision : le lone def AVAIT-il un libellé (son écho, lui, est déjà réglé per-def, r27)
    loneTitle = displayTitle ?? null; // un title authoré n'est JAMAIS réécrit en nu — suivi à part depuis r22
  }
  // le suffixe AUTO « · plot N » ne se justifie que s'il y a plusieurs defs survivants — un
  // script dont les autres sinks ont été skippés garde son label nu (finding pass-2)… SAUF
  // si l'auteur a posé un label explicite (alias `as` OU title) : on ne l'écrase jamais (finding pass-3).
  // — la suppression d'ÉCHO (« hausse · hausse » n'informe personne, r21) vit PER-DEF depuis
  // r26/r27, par LE prédicat partagé `estEcho` (voir sa définition : l'historique r22→r26 des
  // quatre formes fausses — brut-à-élidé, deux élisions, garde ≤ 48 inerte, entier-à-élidé —
  // chacune mesurée, est la raison du partage). Deux bornes restent ICI, chacune mesurée :
  // (1) un `title:` authoré n'est JAMAIS réécrit (garde `loneTitle`, r22 — sans elle la clause
  // écrasait le title, deux surfaces divergentes) ; (2) seul le def SANS libellé se ré-écrit —
  // un libellé a réglé son écho per-def, un alias ≠ voix garde son suffixe (`plot close as z`
  // ⇒ « close as z · z », le suffixe y DISTINGUE la série).
  // r27 : la branche d'écho de cette clause (else-if estEcho(loneAlias)) a été SUPPRIMÉE — code
  // MORT depuis que la clause per-def porte LE MÊME prédicat (estEcho) et LA MÊME émission
  // (safeLabel du libellé entier) : loneAlias EST le stmtLbl du lone def, la post-boucle
  // ré-émettait ce que le per-def venait d'écrire. Attrapé par le catalogue (LBL-lone-echo
  // SURVIVED sur expect=killed — le patron nowsp/crlf, une domination créée par le refactor du
  // même round) ; supprimé plutôt que documenté-équivalent. Ne reste que la ré-écriture NUE du
  // lone def SANS libellé — celle-là, le per-def ne la fait pas (stmtLbl null ⇒ composé).
  const plottable = defs.filter((d) => d.def.mode !== 'barcolor'); // un barcolor auxiliaire ne pollue pas le label
  if (plottable.length === 1 && loneTitle === null && loneAlias === null) plottable[0].def.label = label;
  return { ok: true, defs, warnings: [...lowered.warnings, ...overrideWarnings], skipped, stats, hasLive: lowered.hasLive };
}

// P2 (bug préexistant exposé par la sonde) : le miroir moteur (indicator-engine.setInstances)
// diffe par (key, type, cfg) — un HOT-SWAP de def sous le MÊME type lui était invisible : le
// cœur gardait l'ancien descripteur et servait les colonnes du SCRIPT PRÉCÉDENT après toute
// édition à forme constante. Chaque register estampille ses defs d'un __regSeq monotone ; la
// signature du miroir l'inclut (REG_SEQ_OF, engine-core) ⇒ re-mirror + gen bump au swap.
let regSeq = 0;

/**
 * Compile + enregistre dans un registry (celui de window.Indicators côté chart).
 * L'enregistrement DOIT précéder addInstance (instances.ts throw sur type inconnu).
 * @returns les types enregistrés (à addInstance dans l'ordre), ou les diagnostics.
 */
export function registerFluxIndicator(
  registry: Record<string, unknown>,
  source: string,
  opts: { id: string; label?: string; wasmRunner?: WasmRunner; onSceneRun?: SceneRunHook; assetsHook?: AssetsHook },
): { ok: true; types: string[]; skipped: string[]; hasLive: boolean; liveSeries: string[] } | { ok: false; diagnostics: Diagnostic[] } {
  const r = compileFluxIndicator(source, opts);
  if (!r.ok) return r;
  const seq = ++regSeq;
  for (const { type, def } of r.defs) { def.__regSeq = seq; registry[type] = def; }
  // T7-PSL : les NOMS des séries des sinks LIVE (dérivés de SinkSpec.live via fluxMeta —
  // zéro champ redondant au méta) ; un sink live SANS série tracée (mark/fill/colorBars)
  // est nommé par son espèce. Rides le register → bridge → panneau (« séries live : … »).
  // r27 (revue A) : le 3ᵉ lecteur parle l'orthographe INTERPOLÉE aussi. r28 (revue A, BASSE) :
  // il lit LA VALEUR résolue au compile (`fluxMeta.stmtVoice` — criblée ou ceinturée à sa
  // source), plus la recette — la table y était reconstruite à CHAQUE enregistrement (compile
  // + register = 2 constructions, hôte compris, aucun sink live requis), et trois textes
  // chiffraient ce coût à l'envers. Le register ne parse plus rien.
  const liveSeries = r.defs.flatMap((d) => {
    const meta = (d.def as { fluxMeta?: FluxDefMeta }).fluxMeta;
    const sink = meta ? meta.dag.sinks[meta.sinkIdx] : undefined;
    if (!sink?.live) return [];
    // nommage panneau : le label du sink (`as` / label de mark — l'identité choisie par
    // l'utilisateur) > les noms de séries joints pour un PLOT (record éclaté :
    // middle/upper/lower) > l'ESPÈCE (mark/fill/colorBars — leur série interne est un canal
    // anonyme 'v', pas un nom parlant).
    const names = (d.def as { series?: Array<{ name?: string }> }).series?.map((s2) => s2.name).filter((nm): nm is string => typeof nm === 'string') ?? [];
    // r23 (revue A) : ce TROISIÈME lecteur était resté BRUT quand r22 normalisait les deux
    // autres (`"\t"` affichait un TAB au panneau, `" "` un nom BLANC). r28 : il ne DÉRIVE plus
    // rien — `stmtVoice` arrive du compile déjà résolu (vide ≡ absent ⇒ null, normalisé,
    // criblé/ceinturé) : LA valeur, une fois, tous les lecteurs.
    return [meta?.stmtVoice ?? (sink.s === 'plot' && names.length ? names.join('/') : sink.s)];
  });
  return { ok: true, types: r.defs.map((d) => d.type), skipped: r.skipped, hasLive: r.hasLive, liveSeries }; // #8.4 badge programme + T7-PSL noms par série
}
