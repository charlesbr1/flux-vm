// src/flux/pack/writer.ts — P2 étape 7d : l'assemblage d'un .fluxpack (NODE, build-time).
//
// DESIGN-flux-wasm-runtime §2.2/§2.6 : le producteur CANONIQUE des octets scellés. Compile
// le module param-RUNTIME + le GATE (sweep), dérive le manifeste (JCS), assemble le ZIP
// déterministe (STORED trié epoch-0). buildFluxPack(source) DÉTERMINISTE : même (source,
// toolchain) ⇒ MÊMES octets — c'est le cœur de la gate rebuild.
//
// Node-only (chaîne binaryen via wasm.ts) : AUCUN module navigateur ne l'importe ; le
// consommateur ouvre un pack via loader.ts (openFluxPack, browser-safe).

import type { Dag } from '../lang/dag.ts';
import { KERNEL_IDS, KERNEL_FIELD_NAMES, MATH_FN_NAMES } from '../lang/dag.ts'; // lint de labels closed
import { BUILTIN_SURFACE_NAMES, BUILTIN_FIELD_NAMES, HOST_REF_NAMES } from '../lang/infer.ts'; // P4-A F2 : le catalogue de SURFACE (stochastic/ichimoku/tenkan… — dissous au lowering, absents de KERNEL_IDS) ; HOST_REF_NAMES : hl2/hlc3/ohlc4 + frères (OBS validation-P, owner GO)
import { UNIT_SURFACE_NAMES } from '../lang/units.ts'; // A14 : symboles/constructeurs/verbes units (toUnit/tempC/km… — même classe de fuite)
import { compileDagWasmPack, compileDagWasm } from '../lang/wasm.ts';
import type { WasmCompileOpts } from '../lang/wasm.ts';
import type { KnobDesc } from '../lang/wasm.ts';
import { DETMATH_ID } from '../lang/wasm-run.ts';
import { FLUXC_VERSION, BINARYEN_PIN } from '../lang/limits.ts';
import { derivePackPresentation } from '../display/indicator.ts';
import { validateScenePlanShape } from '../lang/draw.ts'; // P3-T2.c : re-validation writer-side du plan embarqué
import type { ScenePlan } from '../lang/draw.ts';
import { zipStore } from './zip.ts';
import { canonicalBytes, sha256hex } from './manifest.ts';
import type { FluxManifest, ParamSchema } from './manifest.ts';

// FLUXC_VERSION / BINARYEN_PIN vivent dans limits.ts (feuille browser-safe : la clé de cache
// canonique L2 les porte, et writer.ts — chaîne binaryen Node-only — n'est pas importable du
// service). Ré-exportée ICI pour le test de LOCKSTEP manifeste ↔ clé (design optimiseur §5).
export { FLUXC_VERSION };

export interface PackBuildOpts {
  name: string; version: string; license: string; author: string;
  /** N_max dynamique (§3.2.7) : la période/délai RÉEL max du programme (`sourceToDag(src, target).maxLen`).
   * AUTORITATIF : vient d'infer, qui distingue une LONGUEUR de tampon d'un param libre — enregistré au
   * manifeste pour le loader-gate `nMax(env) ≥ maxLen`. */
  maxLen: number;
  /** N_max dynamique (§3.2.7) : le plafond `nMax` de la CIBLE de compilation (défaut navigateur `N_MAX`
   * dans compileDagWasmPack) — le GATE (émission + oracle interp + sweep) valide les périodes contre lui.
   * Doit être ≥ maxLen (un pack serveur période 50000 exige nMax = N_MAX_SERVER). */
  nMax?: number;
  kind?: FluxManifest['kind'];
  distribution?: 'open' | 'closed';   // licensed = étape ultérieure (chiffrement)
  capacity?: number;
  /** source Flux lisible — livrée SEULEMENT si distribution 'open' (forkable + vérifiable §2.4).
   *  C'est le SEUL artefact « transparent » : l'IR compilé n'est JAMAIS livré ; le consommateur le
   *  re-dérive de la source (verifyPack) pour prouver wasm≡source. */
  source?: string;
  /** rulings closed-pack (décisions owner §5) — sémantique de pack FERMÉ, refus total sur open
   *  (un pack open livre sa source : rien à cacher, et verifyPack recompile en mode NOMINAL —
   *  accepter ces opts sur open fabriquerait un pack honnête que verify accuserait de mentir).
   *  labelPolicy : défaut 'neutral' si closed ('authored' si open) — 'neutral' = les labels sont
   *  une COPY D'AUTEUR, jamais dérivés de la structure : jetons positionnels s{i}/s{i}.a sauf
   *  alias authorés ; un alias qui répète un nom du catalogue déclenche un LINT (lints[]). */
  labelPolicy?: 'authored' | 'neutral';
  /** réglages SCELLÉS (opt-out explicite du runtime-par-défaut closed) : compile CONST — les
   *  défauts de la source sont foldés, AUCUN knob exposé (params: [], pas de bloc mémoire) ⇒
   *  le réglage n'est ni fingerprintable ni ajustable. UN artefact = UNE configuration,
   *  gatée exactement (gate.paramSweep = 1). */
  sealedSettings?: true;
  /** P3-T2.c : le ScenePlan (IR canvas T2.a/T2.b — `lowerToDag(...).scenePlan`) embarqué dans
   *  module/meta.json en OBJET brut : canonicalBytes (JCS récursif) rend les octets ≡
   *  encodeScenePlan(plan) — LA forme des goldens, sans double-échappement. Clé OPTIONNELLE :
   *  absente, le pack est byte-identique à pré-T2.c (goldens packHash intacts). RE-VALIDÉ ici
   *  contre le module compilé (fail-closed : un plan apparié au dag d'un AUTRE script serait
   *  bien-formé et cohérent-par-hasard au loader — refusé à la source, classe A-LOW-2).
   *  PROVENANCE (packs open) : verifyPack exige plan livré ≡ plan re-dérivé de la source,
   *  PRÉSENCE comprise — compiler une source à scène et omettre le plan rend le pack
   *  invérifiable (l'omission est une forge de display). */
  scenePlan?: ScenePlan | null;
  icon?: { path: string; bytes: Uint8Array };
  /** TEST-ONLY (patron _imports/_noOptimize) : transmis à compileDagWasmPack — prouvent le
   *  refus de sceller sous optDiag et le diagnostic verify « toolchain antérieure ». */
  _optRules?: WasmCompileOpts['_optRules'];
  optLevel?: WasmCompileOpts['optLevel'];
}

/** schéma de knob → ParamSchema (nom `k<id>` = convention chart ; step 1 int / 0.01 float). */
function paramSchemaOf(knobs: KnobDesc[]): ParamSchema[] {
  return knobs.map((k) => ({
    name: 'k' + k.id, kind: k.kind, default: k.def,
    lo: Number.isFinite(k.lo) ? k.lo : null, hi: Number.isFinite(k.hi) ? k.hi : null,
    step: k.kind === 'int' ? 1 : 0.01,
  }));
}

/** assemble un .fluxpack DÉTERMINISTE + rend packHash/wasmHash (+ lints closed). Compile+gate compris. */
export async function buildFluxPack(dag: Dag, opts: PackBuildOpts): Promise<{ ok: true; pack: Uint8Array; packHash: string; wasmHash: string; sweep: number; lints: string[] } | { ok: false; error: string }> {
  const dist = opts.distribution ?? 'open';
  // rulings closed-pack (décisions owner §5) : sémantique FERMÉE seulement — refus AVANT compile.
  if (dist !== 'closed' && opts.sealedSettings) {
    return { ok: false, error: "sealedSettings est réservé aux packs closed — un pack open livre sa source et verifyPack recompile en mode runtime NOMINAL (un open scellé serait accusé de mentir)" };
  }
  if (dist !== 'closed' && opts.labelPolicy === 'neutral') {
    return { ok: false, error: "labelPolicy 'neutral' est réservé aux packs closed — verifyPack re-dérive la présentation AUTHORÉE d'un pack open (un open neutre serait accusé de mentir)" };
  }
  const labelPolicy = opts.labelPolicy ?? (dist === 'closed' ? 'neutral' : 'authored');

  // capacité PLANCHÉE à maxLen (N_max dynamique) : un pack SERVEUR à période > la longueur du corpus de
  // gate (capé) aurait sinon capacityMax < sa plus longue période ⇒ ce kernel ne produit QUE du na (pack
  // silencieusement inutilisable). No-op navigateur (maxLen ≤ 10000 ≤ corpus). L'appelant peut demander PLUS.
  const common = { capacity: Math.max(opts.capacity ?? 0, opts.maxLen), nMax: opts.nMax, ...(opts._optRules ? { _optRules: opts._optRules } : {}), ...(opts.optLevel !== undefined ? { optLevel: opts.optLevel } : {}) };
  // mode d'émission : RUNTIME par défaut (closed ET open — le réglage vit dans le bloc de params,
  // jamais dans les octets) ; sealedSettings (closed) = opt-out CONST, défauts foldés, zéro knob.
  // manifestMaxLen (P4-A F4) : un pack SCELLÉ enregistre le maxLen du programme RÉSOLU aux
  // défauts (compileDagWasm.maxLen) — pas la borne du knob que le scellage vient d'EFFACER
  // (opts.maxLen, bornes-hautes comprises) : le loader-gate sur-exigeait ET murmurait la
  // borne effacée. Un pack runtime garde opts.maxLen (les bornes SONT sa surface réelle).
  // TOTALITÉ de la jambe COMPILE (scellage P S2-A F2) : l'assemblage du méta DANS la compile
  // (metaSafeKinds, wasm.ts) lit sinks[].kinds ; un dag forgé (`kinds: 42`, `kinds: [null]`)
  // y jetait un TypeError HORS du try d'assemblage — P4bis-A F2 puis S1-A F2 avaient couvert
  // shippedMeta puis la présentation, mais la compile s'exécute AVANT les deux (et
  // validateDagShape ne valide que deps). Enveloppe locale : rejet PROPRE, même contrat.
  const compiled = (() => {
    try {
      return opts.sealedSettings
        ? (() => { const c = compileDagWasm(dag, common); return c.ok ? { ok: true as const, mod: c.mod, knobs: [] as KnobDesc[], sweep: 1, manifestMaxLen: c.maxLen, optDiag: c.optDiag } : c; })()
        : (() => { const c = compileDagWasmPack(dag, common); return c.ok ? { ok: true as const, mod: c.mod, knobs: c.knobs, sweep: c.sweep, manifestMaxLen: opts.maxLen, optDiag: c.optDiag } : c; })();
    } catch (e) {
      return { ok: false as const, error: `compile du pack impossible (dag aux sinks forgés ?) : ${String(e)}` };
    }
  })();
  if (!compiled.ok) return { ok: false, error: compiled.error };
  // provenance sous fallback (design §5, prérequis M1) : un pack scellé DOIT être la sortie
  // NOMINALE de la toolchain — un artefact de secours (optimiseur écarté par sa gate) serait
  // rejeté par un verify dont la gate ne diverge pas ; refuser de sceller, corriger la règle.
  if (compiled.optDiag !== undefined) return { ok: false, error: `pack non scellable : ${compiled.optDiag} (toolchain non-nominale — corriger la règle, design optimiseur §5)` };
  const wasm = compiled.mod.bytes;
  const wasmHash = await sha256hex(wasm);
  const detHash = await sha256hex(new TextEncoder().encode(DETMATH_ID));

  // TOTALITÉ (contrat : buildFluxPack rend {ok:false}, jamais un throw) : on enveloppe TOUT
  // l'assemblage DEPUIS LA PRÉSENTATION (scellage P S1-A F2 : derivePackPresentation en
  // authored fait sink.names.slice(…) — un dag forgé `sinks[].names = 42` jetait un TypeError
  // sur les voies authored [open par défaut, closed+authored explicite] ; le fix P4bis-A F2
  // n'avait couvert que la voie neutral, dont le slice vit dans shippedMeta ; validateDagShape
  // ne valide que deps, jamais names), manifeste et shippedMeta COMPRIS (P4bis-A LOW). Rejets :
  // (a) jcs REFUSE une valeur NON FINIE — depuis la revue C (metaSafeKinds null PAR BORNE, les bornes osc
  // débordées comme `rsi·1e308` → osc(0,∞) SÉRIALISENT désormais et packent), cette branche est une DÉFENSE
  // EN PROFONDEUR (aucun programme légal connu ne l'atteint — un futur champ non-fini du manifeste la
  // re-déclencherait) ; (b) zipStore REFUSE un nom d'entrée invalide/dupliqué (ex. un `icon.path` malformé
  // passé par l'appelant) — le cas VIVANT ; (c) présentation/méta d'un dag aux sinks forgés (ci-dessus).
  // §2.4 (décision owner) : un pack `open` livre la SOURCE — JAMAIS l'IR compilé ; verify le re-dérive.
  const lints: string[] = [];
  let pack: Uint8Array;
  try {
    const presentation = derivePackPresentation(dag, labelPolicy);
    // LINT de labels (closed, décision owner §5) : un alias/titre AUTHORÉ qui répète un nom du
    // catalogue re-fuit la structure que 'neutral' vient de cacher. Le catalogue est celui de la
    // SURFACE du langage (P4-A F2 : les compositions stochastic/ichimoku/adx… se dissolvent au
    // lowering — KERNEL_IDS seul ratait les vanity-aliases les PLUS probables, ceux que
    // l'utilisateur tape) ∪ le registre interne (ceinture) ∪ champs de records ∪ fns math —
    // tous DÉRIVÉS (anti-drift). AVERTISSEMENT retourné, jamais un refus — la copy d'auteur
    // reste souveraine ; le jeton propre `s{i}` (non-authoré) est EXEMPTÉ des deux branches
    // (S2-B F1 : il MATCHE le registre — pivotStandard.s1/s2/s3 ∈ BUILTIN_FIELD_NAMES).
    if (dist === 'closed') {
      const catalog = new Set([
        ...BUILTIN_SURFACE_NAMES, ...BUILTIN_FIELD_NAMES,
        ...KERNEL_IDS, ...KERNEL_FIELD_NAMES, ...MATH_FN_NAMES,
        ...HOST_REF_NAMES, // hl2/hlc3/ohlc4 + close/open/… (host refs — même classe de fuite, M-HR1)
        ...UNIT_SURFACE_NAMES, // A14 : toUnit/unit/meas/tempC…/km… (dérivés du catalogue units)
      ].map((s) => s.toLowerCase()));
      presentation.forEach((s, i) => {
        for (const [what, v] of [['label', s.label], ['title', s.title]] as const) {
          if (typeof v !== 'string') continue;
          // Scellage P S2-B F1 : le jeton positionnel PROPRE du sink (auto-généré sans alias,
          // ou alias ≡ son propre jeton — inerte) n'est JAMAIS linté : il n'authore rien (il
          // EST la neutralisation) et le registre contient des noms EN FORME de jeton
          // (pivotStandard.s1/s2/s3) — sans cette exemption, tout pack closed-neutral ≥ 2
          // sinks sans alias lintait ses propres jetons s1/s2/s3 en « fuite de structure ».
          if (labelPolicy === 'neutral' && what === 'label' && v === `s${i}`) continue;
          const vt = v.trim(); // scellage U R1 OBS-2 : « hl2 » avec espaces contournait le lint — comparaison TRIMMÉE (l'exemption own-token reste sur v EXACT : un jeton espacé est AUTHORÉ)
          if (labelPolicy === 'neutral' && what === 'label' && /^s\d+(\.[a-z0-9]+)?$/i.test(vt)) {
            // P4-A F3 : un alias EN FORME de jeton positionnel (« s1 ») entre en collision
            // silencieuse avec le jeton d'un AUTRE sink — ambiguïté que l'auteur n'a pas écrite.
            // PRIORITAIRE sur le catalogue (S2-B F1) : « s1 » est AUSSI un nom du registre —
            // le diagnostic utile est la collision, pas la fuite.
            lints.push(`presentation[${i}].label « ${v} » a la forme d'un jeton positionnel — collision possible avec les labels neutres des autres sinks (renommer, ou assumer)`);
          } else if (catalog.has(vt.toLowerCase())) {
            lints.push(`presentation[${i}].${what} « ${v} » répète un nom du catalogue — fuite de structure d'un pack closed (renommer, ou assumer)`);
          }
        }
      });
    }

    const manifest: FluxManifest = {
      format: 'fluxpack/1',
      kind: opts.kind ?? 'indicator',
      distribution: dist,
      name: opts.name, version: opts.version, license: opts.license, author: opts.author,
      wasmHash,
      compiler: { fluxc: FLUXC_VERSION, binaryen: BINARYEN_PIN },
      pinnedRoutines: { detMath: detHash },
      memory: { pages: compiled.mod.meta.pages, stateCells: compiled.mod.meta.stateBytes / 8, capacityMax: compiled.mod.capacity },
      maxLen: compiled.manifestMaxLen,
      params: paramSchemaOf(compiled.knobs),
      presentation,
      capabilities: [],
      gate: { corpusBars: compiled.mod.gate.bars, sinkColumns: compiled.mod.gate.sinkColumns, liveChecked: compiled.mod.gate.liveChecked, paramSweep: compiled.sweep },
    };

    // P4-A F1 (HIGH) : module/meta.json embarque CompiledMeta.sinks[].label/names BRUTS — sans
    // neutralisation, la structure que 'neutral' cache au manifeste voyagerait EN CLAIR dans le
    // MÊME artefact et ressortirait par l'API supportée (openFluxPack(...).run().sinks[].names).
    // Sous 'neutral', le méta LIVRÉ porte les MÊMES labels/names que la présentation (alias
    // authoré ?? jeton `s{i}` ; jetons de série sur [0, nSeries), null au-delà [canal couleur]) :
    // manifeste ≡ méta ≡ sortie runtime — UNE vérité. Les champs FONCTIONNELS (kinds, colOffsets,
    // layout) sont intacts ; l'identité d'attache (SNAP preimage = stateBytes|paramCells) ignore
    // les noms ; verify n'est jamais concerné (closed = pas de source). Les octets WASM, eux,
    // n'embarquent aucun nom (prouvé revue P4-A, scan de chaînes).
    // P3.1 : `usedCols` est un HINT d'élagage du chemin LIVE (compileDagWasm) — il ne voyage PAS
    // dans meta.json (phase 1 : les packs restent au fallback 63 = 6 colonnes copiées). L'exclure
    // ici garde le schéma FERMÉ du loader (META_KEYS) et les goldens packHash INCHANGÉS ; l'élagage
    // des packs (extension de schéma + bump goldens + revue loader) est une étape ultérieure.
    const { usedCols: _usedCols, ...packMeta } = compiled.mod.meta;
    const labeledMeta = labelPolicy === 'neutral'
      ? {
        ...packMeta,
        sinks: packMeta.sinks.map((s, i) => ({
          ...s,
          label: presentation[i].label,
          names: s.names.map((_, j) => (j < presentation[i].names.length ? presentation[i].names[j] : null)),
        })),
      }
      : packMeta;
    // P3-T2.c : le plan est RE-VALIDÉ contre le module COMPILÉ (pas contre le Dag d'entrée) —
    // la cohérence porteur = plan.feeds ≡ colonnes réelles du sink 'feed' émis. Fail-closed :
    // mieux vaut aucun pack qu'un pack au display incohérent (classe A-LOW-2).
    let shippedMeta: Record<string, unknown> = labeledMeta;
    if (opts.scenePlan != null) {
      const feedSink = compiled.mod.meta.sinks.find((s) => s.s === 'feed');
      const v = validateScenePlanShape(opts.scenePlan, feedSink ? feedSink.kinds.length : 0);
      if (!v.ok) return { ok: false as const, error: `pack : opts.scenePlan ≠ module compilé (plan d'un autre script ?) — ${v.error}` };
      shippedMeta = { ...labeledMeta, scenePlan: opts.scenePlan };
    }
    const entries = [
      { name: 'manifest.json', data: canonicalBytes(manifest) },
      { name: 'module/analysis.wasm', data: wasm },
      { name: 'module/meta.json', data: canonicalBytes(shippedMeta) }, // CompiledMeta sérialisable : le consommateur attache SANS le Dag
    ];
    if (dist === 'open' && opts.source !== undefined) entries.push({ name: 'src/main.flux', data: new TextEncoder().encode(opts.source) });
    if (opts.icon) entries.push({ name: opts.icon.path, data: opts.icon.bytes });
    pack = zipStore(entries);
  } catch (e) {
    return { ok: false, error: `assemblage du pack impossible (présentation/méta-sinks forgés / valeur non finie / nom d'entrée invalide) : ${String(e)}` };
  }
  const packHash = await sha256hex(pack);
  return { ok: true, pack, packHash, wasmHash, sweep: compiled.sweep, lints };
}
