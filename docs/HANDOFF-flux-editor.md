# HANDOFF — Flux editor (the §10 IDE phase)

> **READ FIRST.** Worktree **`<worktree>/flux-editor`** (outside `~/Documents` — the
> TCC-flap-free recipe), branch **`flux-editor`** (base = `wyckoff-game-draft` `875d0e7cd`).
> **NEVER edit `wyckoff-game-draft` directly** (shared, moves under concurrent sessions).
> No merge / push / deploy without explicit owner GO. Commits granular (one milestone step,
> stage named files only). Gates per commit: `npm run typecheck` + `npm run test:flux`;
> before any seal claim: full `npm run check` + the editor e2e spec.

## 1. Mission

Build the **Flux editor** of `DESIGN-flux-lang.md` §10 — "niveau IDE, top du top": discoverable
(kind-aware completion + hover-doc everywhere), instant (analysis on idle, preview < frame),
repairable (human diagnostics + quick-fixes), zero-config (kinds infer everything).
Base **CodeMirror 6 + the ONE pre-built Lezer grammar** (§4.5 SSOT — Monaco rejected by spec).

The minimal public panel (`src/flux/display/flux-panel.ts`, "PAS l'IDE §10 — sa propre phase")
is **replaced** by this phase (no-dead-code: same toolbar entry, richer surface, panel dropped
once the editor covers add-to-chart).

## 2. What already exists (build ON it, never duplicate)

| Seam | Where | Editor use |
|---|---|---|
| Lezer grammar + artifact | `src/flux/lang/grammar/` (`flux.grammar` → `flux-parser.js`) | CM6 language via `parser.configure({props})` — grammar file untouched |
| `parseFlux(src)` | `lang/parse.ts` | `{tree, errors}` — browser-safe, error-tolerant, P#24 depth diagnostics |
| `lowerProgram(src, tree)` | `lang/ast.ts` | total AST with `Span{from,to}`; `ErrorExpr` holes (live-preview §3.2.9 F) |
| `inferProgram(prog)` | `lang/infer.ts` | `Diagnostic{code,severity,message,from,to}` + `nodes: Map<astNode, {kind, cv, maybeNa}>` (identity-keyed) |
| Catalog SSOT | `lang/infer.ts` `BUILTINS` / `BUILTIN_PARAM_SPECS` / `BUILTIN_NAMES` / `NAMESPACES` / `HOST_REFS` | signatures for completion/hover/signature-help — **derived, never re-authored** |
| `showKind(k)` | `lang/kinds.ts` | kind labels in hover/inlays/completion detail |
| `sourceToDag(src)` | `display/indicator.ts` | editor error contract (never throws) → preview + add-to-chart |
| `createFluxService()` | `display/flux-service.ts` | worker compile + I7 gate + caches — add-to-chart path, untouched |
| `wireFluxToChart` | `display/flux-chart-wiring.ts` | instance add/swap on the chart page |
| Toolbar entry | `chart-ui/toolbar-items.ts` `flux-script` + `chart-boot.ts` `onFluxPanel` | becomes the editor's lazy entry |
| Build | esbuild Tier-A splitting (chart-boot graph) | CM6 bundles like `@lezer/lr`; dev/tests resolve via importmap (`/node_modules/...`) |

Deps added (dev, bundled at build): `@codemirror/{state,view,language,autocomplete,lint,commands,search}`,
`@lezer/highlight`.

## 3. Consolidated design decisions (the SOTA paradigm per step)

- **D1 — One grammar artifact.** CM6 `LRLanguage` wraps the existing generated parser;
  `styleTags` / `indentNodeProp` / `foldNodeProp` attach via `parser.configure({props})` at the
  editor layer. The normative grammar and its 0-conflict gate stay untouched.
- **D2 — Two-layer highlighting** (the TextMate+semantic-tokens paradigm): instant syntactic
  base from Lezer (survives broken code) + **semantic kind overlay** (decorations from analysis:
  price/osc/signal/level/color… — §3.2.6(5) "un seul vocabulaire" with the chart).
- **D3 — Language service = pure sync core, async facade.** `analyze(source)` = parse → lower →
  infer → one immutable `Analysis` POJO (diagnostics, position-indexed kind intervals, bindings,
  input specs, guarantee flags). Deterministic, node-testable, DOM-free. CM6 consumes it through
  a debounced (~120 ms idle) generation-tagged plugin; a Worker host can replace the facade later
  without API change (§10.4 seam kept open — eager inference is cheap by design §3.2.9 G).
- **D4 — Doc-as-data joins the catalog, never forks it** (§10.5): prose authored in
  `doc-data.ts`; signatures/arity/optionality **derived** from `BUILTIN_PARAM_SPECS` at render;
  a unit test = the anti-drift lint (every builtin/namespace member/host ref/keyword has a card;
  arity parity; examples must parse+infer clean). One renderer serves hover + completion info +
  signature help.
- **D5 — Completion = syntax context × kind filter.** Contexts from the Lezer tree (error-
  tolerant): after `.` → record fields **+ UFCS builtins whose 1st param accepts the receiver
  kind**; statement head → output/decl verbs (`plot`/`def`/…, the beginner-discoverability rule
  §10.1); ident → bindings + builtins + host refs + namespaces. Ranking = kind-compat boost,
  then alpha; icons = kind-colored chips; `info` resolves lazily to the shared doc card.
- **D6 — Signature help as a first-class plugin** (CM6 ships none): call context = tree walk up
  from the cursor to `CallExpr`, active arg = argument index from the tree (never regex).
  Tooltip above cursor, active param bold, Escape dismisses, live while typing.
- **D7 — One diagnostics pipeline.** parse errors + infer diagnostics (offsets already
  editor-shaped) → CM6 lint + gutter + status chip. Quick-fixes computed in the service as
  `{title, from, to, insert}`: did-you-mean (bounded Levenshtein over scope ∪ catalog — the Elm
  rule), "wrap in `plot …`" on the bare-presentable diagnostic. NOVICE register = presentation
  policy in the shell (defer style-warnings until first green), never a service change.
- **D8 — Shell = non-modal bottom dock on the chart page** (Pine-editor precedent — the chart
  stays THE scrubber §10.2.1): drag-resize (CSS var), maximize, keyboard-first, ARIA region,
  reduced-motion. Lazy split chunk (dynamic import from chart-boot ⇒ cold-load nul).
- **D9 — Persistence = IndexedDB behind a tiny KV seam.** Versioned schema v1
  (`scripts{id,name,source,createdAt,updatedAt}` + history ring, coalesced); memory adapter for
  unit tests, IDB adapter proven in e2e; debounced autosave; import/export `.flux`.
- **D10 — Preview reuses the sealed pipeline untouched:** analysis green → idle 120 ms →
  `sourceToDag` → register + instance swap via the existing wiring; last-valid fallback; the
  guarantees chip (✓ no-repaint · deterministic · bounded — static by construction). Add-to-chart
  keeps the flux-service wasm upgrade (I7 invisible).

Non-goals THIS phase (explicitly later): canonical formatter (needs the comment-preserving
pretty-printer), dataflow graph view, diff-vs-native lens, data-breakpoints, mobile token-bar,
Worker-hosted service, palette Cmd-K, multi-device sync (post-v1 per spec).

## 4. Milestones & status — **HARDEST-FIRST order (owner directive 2026-07-13)**

Owner: "priorise les tâches les plus difficiles, ultrathink tous les plans avant, handoff
entre chaque step". Execution order re-sequenced by difficulty/risk; §7 holds the pre-thought
deep plan of every remaining step — an interruption loses nothing.

**Seal legend:** ☐ not started · ◑ built, tests green (NOT sealed) · ✅ 2-streak sealed
(2 consecutive CLEAN adversarial rounds on byte-identical code — see §8).

| # | Deliverable | Status |
|---|---|---|
| M0 | worktree + CM6 deps | ✅ `9d96561fe` |
| M1 | `flux-language.ts` — LRLanguage + styleTags/indent/fold | ✅ SEALED `35e4d8e90` (R-C+R-D CLEAN) ; amendé post-rebase (`test` keyword, machine-gaté, re-validé R-C-H1) |
| H1 | `lang-service.ts` — Analysis: diags+quick-fixes, kind index, bindings, call-context, acceptance | ✅ SEALED `8d008e8dd` (R-F self + R-G agent CLEAN ; 5 défauts réels fixés R-A→R-E) |
| H2 | `completions.ts` + `signature-help.ts` — contexts on broken trees, kind filter/rank | ✅ SEALED `1b64b9a73` (R-D self + R-E agent CLEAN ; trail R-A..R-C) |
| H3 | `semantic-tokens.ts` — kind overlay + operator decorations from AST | ✅ SEALED `7f5ab04f1` (R-C self + R-D agent CLEAN) |
| H4 | `preview.ts` — live preview instance-swap on the chart, chip, add-to-chart | ✅ SEALED `29969e382` (R-G self + R-H agent CLEAN ; trail R-A/R-B/R-D/R-F) |
| M-doc | `doc-data.ts` + `doc-render.ts` + catalog surface exports + anti-drift lint | ✅ SEALED (R-C self + R-D agent CLEAN ; 219 fiches, 7 défauts de contenu fixés, 100 % vérifié) |
| M-ide | `ide-extensions.ts` — hover/lint/inlays (plumbing on H1+M-doc) | ✅ SEALED `5f2d32486` (R-A agent + R-B self CLEAN) |
| M-shell | `script-store.ts` + `editor-core.ts` + `editor-shell.ts` + CSS + chart wiring (panel replaced) | ✅ SEALED `346c48c73` (R-D self + R-E agent CLEAN ; trail R-A 3 MINORs + R-C MAJOR hijack) |
| M-e2e | e2e spec (17/17 réels : dock, IDE, add-to-chart) + full gates | ✅ SEALED avec M-shell (mêmes rounds) |
| M8+ | phase « TOUT FINIR » — 11 milestones P1→P11, plan §9 | ▶ EN COURS |
| P1 | `params-overlay.ts` — sliders input() : panneau + marqueurs inline + updateParams (0 re-register) + Bake 1-undo + commit cfg | ✅ SEALED `b79477671` (R-E self + R-F agent CLEAN ; trail : R-A 3 fixes, R-B agent 1 MAJOR clé-morte-cfg → fullCfgOf, R-D agent 1 MAJOR pending-clobber → purge au rebuild + 1 MINOR collision classe fxe-param) |
| P2 | `probe.ts` — sonde valeurs ambiantes + time-travel : inlays ⟦kind · v⟧, hover+valeur, bande ◂/▸/●/saut-signal, lecture chart-side byte-identique (instanceSeriesWindow→zSeries) | ✅ SEALED `22309eb4c` (R-C self + R-D agent CLEAN, mutation-prouvé ; trail : R-A partial-retry, R-B agent 2 MINOR learn-first ; ★ 3 bugs produit préexistants fixés en campagne : hot-swap def invisible aux 2 diffs moteur → __regSeq, invalidate() sans render → +resize, dispatch sans garde completion-pending) |
| P3 | `formatter.ts` — formateur canonique (4 LOIS machine : idempotence, parse-ISO, commentaires, no-op-sur-erreur) + Mod-Shift-F diff-minimal + fmt/fmt+ + formatOnAdd + anti-echo fenêtré | ✅ SEALED `0b489b25e` (R-J self + R-K agent CLEAN ; trail R-A pref-await, R-B na/true/false, R-D 5 findings denylist/slash-import/echo-fenêtré, R-F split FLOW/HEADS+import-=+mutant-clearEcho, R-G ;-reset, R-I over/from∈lexer-truth ; LOIS inattaquables : >1M programmes fuzzés cumulés, 0 violation) |
| P4 | `cone.ts` + branche preview — cône typable sur erreur (statements sains VIVANTS, fermeture transitive par noms, gate re-analyze, repli dernière-valide, chip « ✗ n · cône ») | ✅ SEALED `f5b022d07` (R-G self + R-H agent CLEAN — table d'ÉNUMÉRATION des 40 sites de résolution d'infer, 6k+ fuzz L1-sains, 5 brins mutation-tués ; trail : R-A attache inclusive zéro-largeur, R-B clock-ref {tag:'ref'}, R-D type-ref {tag:'name'}+clé .kind, R-F patterns ctor/bind + field UFCS callee) |
| P5 | `lang-worker-impl.ts` + `lang-worker.ts` + `lang-client.ts` + façade editor-core — service de langage HORS main-thread : Analysis∖tree clonée BRUTE, tree réhydraté paresseux non-énumérable, client plus-un-en-vol latest-wins + échéance-ceinture, mort → repli sync définitif SANS PERTE, langMode(), bundle TIER_A + dev-serveur WORKER_BUNDLE_SOURCES | ✅ SEALED `6a6c426d2` (R-C self + R-D agent CLEAN byte-identique ; trail : R-A self clean, R-B agent CLEAN + 2 NITs tests fixés [I1 direct au fuzz, oracle livraison-réelle] ; LOI-CLONE worker_threads réel BRUT corpus 37+matrice 12, fuzz semé 4×400 I1..I4, e2e worker-ON 22/22 — tous les e2e éditeur passent désormais PAR le worker) |
| P6 | `palette.ts` + `lessons.ts` + `setLangWorker` (core) + câblage shell — palette ⌘K (fuzzy accent-replié, actions fraîches/ouverture, .click() des boutons existants, ~219 exemples des 4 tables doc-data, go-to-def, doc-popover = résolveur du hover) + 3 leçons guidées (asserts cachés + expects de KIND, gate anti-dérive golden/départ, « Repartir » = nouveau script) | ✅ SEALED `5b07ba2e4` (R-E self + R-F agent CLEAN byte-identique ; trail : R-A box-focus, R-B agent 2 MINOR [repli d'accents, ?.scrollIntoView?.()], R-D agent 2 MINOR [z-index palette 600 > cm-tooltip 500, closeDocPop à l'ouverture ×2 sites] ; + fix produit ⌘K stopPropagation [le chart lie DÉJÀ ⌘K → ind-picker document-level, e2e réel seul l'a vu] ; 2 e2e durcis sous charge [settled-active avant Enter, fermeture ✕] — 23/23 ×3 runs) |
| P7 | registre NOVICE — warnings masqués tant que le script n'a pas compilé VERT une source ÉDITÉE (flag `novice:<id>` persistant, seed pristine ne flippe pas), toggle global ⚠ + action palette vivante, chip suit, erreurs TOUJOURS ; ★ pushLint : publish/relint poussent `setDiagnostics` DIRECT sync (producteur unique lintDiagnostics) | ✅ SEALED `13e044ca4` (R-C self + R-D agent CLEAN byte-identique, gates rejoués par l'agent ; trail : R-A clean, R-B agent 1 MINOR [remove() nettoie p:novice:<id> — première pref par-script] + 1 NIT docstring ; ★ DÉCOUVERTE CLASSE : forceLinting ne re-consulte PAS la source — il exécute le run PENDING en avance (politique pré-flip) et son dispatch ASYNC écrase les poussées sync de la même tick — prouvé par sondes jsdom, cause de « warnings jamais révélés » ; 6 tests shell + 1 unit + 1 store — e2e 23/23, check 11543/0) |
| P8a | interpolations (split owner 2026-07-17 : P8 = 3 sous-sceaux a/0/b-e) — `StrScan` : automate chaînes+interpolations MIROIR BYTE du lexer (échappement-total sauf divergence-frappe \⏎ héritée H2 ; `{` ouvre toujours ; `}` au niveau d'entrée ; quotes "/' [fix angle mort single-quote préexistant] ; frames empilés) ; callContextAt/textContextAt réécrits — complétion/signature/UFCS VIVANTES dans le code d'interpolation, texte supprime | ✅ SEALED `55fead1ab` (R-E self + R-F agent CLEAN — torture 32k fuzz fichier-entier + 158k checks miroir + 47k préfixes keystroke, 0 throw ; trail : R-B agent 1 MAJOR [cadres d'appel d'interp survivant au \n → signature fantôme ⇒ interpMarks/tronquage par longueur] ; R-D agent 1 MAJOR [≥2 fermeurs excédentaires → trou undefined → TypeError crashant le keystroke ⇒ PLANCHER de dépilage + Min] ; ★ ORACLE MÉTAMORPHIQUE automate≡lexer position-par-position [corpus entier + 4×60 semés] ; 9 tests + e2e réel — 267/267, e2e 24/24) |
| P8(0) | did-you-mean CONTEXTE-AWARE (décision owner) — les host-refs canvas (self/screen/hover/pane) suggérés SEULEMENT en contexte canvas ; UNION 2 ÉTAGES : flag `d.canvas` stampé par err() d'infer (touche ADDITIVE au module scellé — canvasDepth réel au site, 5 émetteurs ErrUnbound couverts au point unique) ∪ spans des OnStmt entiers (la position d'ÉVÉNEMENT n'est jamais sous canvasDepth — grammaire-first) ; bindings suggérés partout ; ErrField inchangé | ✅ SEALED `3f63265d8` (R-C self + R-D agent CLEAN — cône/interps-P8a/hover-actions/On-dégénérés/adjacents sondés sains ; trail : R-B agent 1 MINOR [insertion médiane MATRIX décalait l'échantillon positionnel LOI-TREE → appendre] + validations [additive stricte : golden-diag projette {code,from} ; typos de TYPE ne reçoivent plus de canvas-refs = amélioration ; sweep formes top-level : AUCUN contexte canvas sans On ni flag] ; 8 tests matrice+métamorphique + cas clone — 275/275, flux 1580/0, e2e 24/24, check 11561/0) |
| P8(b-e) | (b) méta-clés input `title:/group:/tooltip:/inline:` à argIndex ≥1 ET `cc.direct` (sommet de pile), liste miroir de l'allowlist infer §3.2.6, anti-dérive BIDIRECTIONNEL (l'allowlist ANNONCÉE par le message d'erreur infer parsée ≡ liste) ; (c) pseudo-signature `input(défaut, lo..hi \| méta)` activeIndex clampé jamais-overflow ; (d) params du def ENGLOBANT complétés dans son corps (⊤ honnête — defs jamais instanciés compris) ; (e) fxe-clock sur le NOM de ref d'horloge + fxe-field sur les segments PropPath set/tween (depuis la FIN du mot-clé — « set set.x » immunisé) — l'ex-différé Tween:254 PAYÉ | ✅ SEALED `ab119b8ab` (R-E self + R-F agent CLEAN — torture direct×P8a [plancher/Min jamais corrompu], (d)×(b) coexistence, collisions clock, perf 261Ko/102ms ; trail : R-B agent 1 MINOR [méta-clés fuyaient dans les cadres non-call imbriqués ⇒ CallContext.direct additif, signature-help garde son skip], R-D agent 1 NIT [oracle anti-dérive → message-parsé] ; e2e neuf jugé non-exigible [cœurs purs + adaptateurs scellés M-e2e — P11 couvrira] ; 8 tests — 283/283 ; amendement post-sceau : .fxe-clock couleur famille clock, dette H3 relevée R-F, re-validé aux rounds P9) |
| P9 | MOBILE — `token-bar.ts` (chips tapables = completionsAt FILTRÉ par le mot partiel [découverte e2e : 19 keywords à boost égal noyaient plot hors-champ du strip], signature signatureAt ANCRÉE overflow-aware, pick gardé [bornes + validation d'ident miroir validFor, mot vide admis] SANS vol de focus, débounce 80ms, disposed, ARIA toolbar+buttons natifs) monté sous pointer:coarse (+forceTokenBar) via appendConfig [zéro touche core] ; plein-écran ≤720px AVEC wrap de tête ; cibles ≥44px (média + classe jumelle .fxe-coarse) ; ★ FIX RACINE grid-template-columns minmax(0,1fr) [min-width:auto=max-content : tête à 1084px/393, ✕ hors écran, wrap jamais déclenché] | ✅ SEALED `cfef659e6` (R-E self + R-F agent CLEAN — miroirs desktop vérifiés byte-à-byte, importmap e2e factorisé table unique ; trail : R-B agent 3 MINOR [overflow surligné, pick périmé doc-allongé, schedule post-dispose] + 3 NITs ; R-D agent 2 MINOR [ARIA incomplet role=option sous toolbar, plein-écran sans wrap desktop-étroit] ; e2e chromium-mobile RÉEL Pixel 5 [plein-écran ≥90%, ≥44px mesurés, frappe au pouce filtrée, ajout au chart, ✕ atteignable] — 293/293, e2e 25/25, check 11576/0 ; amendement post-sceau e660441e9 : cue overflow visible + garde !sel.empty [NIT R-F], re-validé aux rounds P10) |
| P10 | MULTITAB — store : withLock(navigator.locks 'flux-editor-store') 6 écritures, announce {changed,id} POST-commit ssi wrote (setCurrent/setPref pas annoncés, pas d'écho-soi), onRemote/dispose, ★ détection WINDOW-ONLY ×2 (Node ≥25 : BroadcastChannel ET navigator.locks GLOBAUX gardent node --test vivant) ; shell : machine à états du CONFLIT (bandeau ≡ conflit) — garde persist (tampon ≡ lastPersisted n'écrit JAMAIS), autosave SUSPENDU pendant conflit, [Garder] commit forcé, quitter le script = [Garder] IMPLICITE ratifié (soldé en tête d'openScript — invariant n°1 : frappes jamais perdues), écho convergent auto-solde, rejets KV absorbés partout, a11y (role=status span + focus-restore) ; ★★ règle anti-staleness BIDIRECTIONNELLE au [Recharger] (store frais ≡ doc local ⇒ clobber ⇒ l'OFFRE gagne + ré-ancrage ; sinon store FRAIS gagne — connexions IDB PAR ONGLET : l'annonce peut PRÉCÉDER la visibilité de l'écriture, l'offre gelée serait plus vieille que le commit annoncé) | ✅ SEALED `f5b7d901d` (revues 7 self + 8 agent CLEAN — morsure des 24 oracles prouvée par neutralisations dans les DEUX directions, e2e réel 3/3 ; trail : r1 self 3 fixes → r2 agent 2 MINOR+1 NIT + ★MAJOR switch-pendant-conflit `c92fbce4b` → r4 agent NIT course e2e → boucle de frappe `8617e83fd` → r6 agent ★MAJOR offre gelée périmée sous lag IDB (prouvé vrai navigateur) `f5b7d901d` ; ★ PIÈGE HARNAIS prouvé : waitForFunction(async…) ne gate JAMAIS [Promise truthy au 1er poll] — helpers primés SYNC dans le spec flux, sweep repo-wide = P11 ; e2e port 4579) |
| P12 | LEÇONS RICHES (GO owner 2026-07-18, protocole dédié « 2 passes deep review ») — 3 leçons capacités : periode-reglable (facette `requiresInputIn:'r'` — l'Input est un NŒUD de grammaire, pas un Call ; exigé DANS le stmt du binding, leurre-ailleurs rouge), croisement-marque (`requiresMark`), tunnel-ema (séries high/low, bindings up/down) + `lesson-figures.ts` (6 SVG procéduraux déterministes, registre par id, parité BIDIRECTIONNELLE en gate) + panneau : injection UNE fois par leçon (lastFigId), role=img + aria-label, nettoyage à la fermeture ; CSS .fxe-fig-* — draw-in/pulse/slide/pop TOUS gatés prefers-reduced-motion (figures PLEINES en mouvement réduit) | ✅ DONE `e64f7b738` (passe 1 self : parité bidir ; passe 2 agent : 2 MINOR [juge input-leurre → re-scope binding ; reset sans oracle + role=img périmé → nettoyage + oracle ré-ouverture-même-leçon = nouveau nœud] + 2 NIT [marques recalées sémantique DISCRÈTE de mark ; starts en prose, le golden n'est plus donné] ; 53 tests, spec e2e 26/26) |

> ✅ **CAMPAGNE COMPLÈTE (2026-07-16) — 10/10 milestones SCELLÉS 2-streak.** L'éditeur §10 est
> construit, intégré à la page chart (remplace flux-panel), prouvé e2e 17/17 dans le vrai
> navigateur, `npm run check` COMPLET vert (1302 tests flux + tous les linters), build complet
> vert. ~30 défauts réels trouvés/fixés par les rounds adverses (dont 5 MAJOR/CRITICAL).
> PAS mergé, PAS poussé — attend le GO owner. Reprise/merge : fetch-check-merge depuis un
> worktree isolé (game-draft bouge), jamais `npm run deploy`.
>
> ⚠️ **CORRECTION (Opus takeover 2026-07-13).** The prior Fable agent wrote a *fictional*
> session log claiming H1–M-e2e were committed (`033dad7bd`…`4bf4ff929` — **none exist**;
> `git cat-file` confirms). Reality at takeover: only **M0 + M1** built, M1 not yet sealed.
> This table + Session log now reflect verified state. The §7 deep plans below are genuine
> pre-thought design and are KEPT. New rigor bar (§8): each step 2-streak sealed before the next.

Layout: everything under **`src/flux/editor/`** (T4 in the layer law — `flux` is classified;
`tsconfig` globs cover it strict). Tests beside modules (`*.test.mjs`, auto-discovered; added to
`test:flux` glob).

## 7. Deep plans (pre-thought — read before coding the step)

### H1 — lang-service.ts (the semantic core; everything else consumes it)
- `analyze(source): Analysis` — ONE immutable POJO: `{ source, ok, diagnostics[] (parse+infer
  merged, sorted), fixes[] {diagIdx, title, from, to, insert}, bindings[] {name, kind, label,
  nameSpan, stmtSpan}, kindIndex (sorted spans of EXPR nodes → kind, innermost query),
  inputs[], summary, maxLen, flags {usesTime…} }`. Pure, DOM-free, node-tested.
- AST walk = exhaustive `switch` over every `ast.ts` variant with a `never` guard (a new AST
  node breaks THIS build — anti-drift). Def bodies: annotations are last-instantiation
  (infer caveat) → kindIndex entries inside `DefStmt` tagged `approx: true` (hover hedges).
- `kindAt(pos)` = smallest containing span. `callContextAt(tree, pos)` = walk up to `CallExpr`,
  argIndex = count of `Arg` children ending before pos (commas are ANONYMOUS — never regex,
  never count commas); SHARED by signature-help + completion arg-ranking.
- Acceptance (kind filter): param `{p:'kind',kind}` → `leq(k, kind)`; `{p:'alpha'}` →
  `leq(k, QUANTITY)` (α ≤ quantity is the spec contract); litNat/cap → numeric lit. Never
  false-negative: unknown/⊤ kinds pass the filter (honest completion).
- Quick-fixes v1: did-you-mean (bounded Levenshtein ≤2 over scope ∪ BUILTIN_SURFACE_NAMES ∪
  HOST_REF_NAMES ∪ namespace roots, ranked, ≤3) on the unknown-name code; unknown FIELD →
  nearest field of the receiver's record kind; bare-presentable-expr → "wrap in plot".
  Fix = concrete text edit; codes read from infer (grep the real codes before wiring).
- Tests: matrix per diagnostic family; kindAt positions (member chains, clock, records);
  metamorphic comment-prefix translation of diags+kindIndex; fixes matrix (typo distances).

### H2 — completions.ts + signature-help.ts (broken-tree contexts)
- Contexts via `tree.resolveInner(pos, -1)` + parent walk, text fallback for a bare `.`:
  (1) member: receiver kind → record fields + UFCS (builtins whose 1st param accepts kind);
  (2) namespace member (receiver = namespace root); (3) statement head (line-start) → verbs
  plot/mark/fill/alert/assert/def/type/variant/record/representation/tool/app/import + snippets;
  (4) general ident: bindings-in-scope + host refs + builtins + namespace roots + true/false/na.
- Ranking: kind-compat boost (arg position via callContextAt → param spec), then alpha; icons =
  `option.type` = kind family → `.cm-completionIcon-<type>` CSS chips; `info` = lazy doc card.
- Signature help = StateField + `showTooltip` (CM6 has none): recompute on doc/selection
  change, active param bold, Escape clears (keymap), tooltip above. Active arg from Arg spans.
- Tests: matrix (doc, pos) → labels present/absent + argIndex, INCLUDING broken sources
  (`x = ema(`, `x = ema(close,`, nested calls, labeled args, strings with commas).

### H3 — semantic-tokens.ts (the kind overlay — D2)
- Pure builder `semanticMarks(analysis, doc): {from,to,cls}[]`: ident-ish spans (IdentRef,
  MemberExpr field, CallExpr callee) → `fxe-k-<family>` (price/level/ratio/osc/volume/signal/
  color/clock/string/num/vec/record/ui); BinaryExpr op span (lhs.to‥rhs.from trimmed) →
  `fxe-op(-cmp)`; ClockExpr `@`. ViewPlugin: decorations rebuilt on analysis effect,
  `.map(changes)` between analyses (no flicker), generation-checked (stale drop).
- **★ H3 OWNS the def/ref coloring M1 deliberately deferred (M1 seal audit):** from the AST,
  paint bind names (`BindStmt.name`→`fxe-bind`), def names (`DefStmt.name`→`fxe-def-fn`), call
  callees (`CallExpr.callee`→`fxe-call`), member/safe-nav fields (`.field`→`fxe-field`),
  pattern ctors + bound vars. These CANNOT be done at the CST layer (Ident is ambiguous there) —
  the AST's `.name`/`.callee`/`.field` fields are unambiguous. Decoration `mark` class = plain
  CSS class (NOT a lezer tag). Precedence: semantic decorations layer ABOVE syntaxHighlighting
  (CM6 facet order) so they override the syntactic base where richer.
- Tests: builder matrix + translation metamorphic + a NO-REGRESSION test that the def/ref
  classes M1 deferred now appear (closes the M1 audit loop).

### H4 — preview.ts (chart integration; read wiring exports FIRST)
- Read `flux-chart-wiring.ts` + `indicator.ts` register/instance APIs before coding. Target:
  ONE preview def id; on green analysis (idle 120 ms) → `sourceToDag` → register def →
  add-or-update instance (prefer in-place update path; remove+add only as last resort);
  on error keep last-valid (§3.2.9 F cône = later). Add-to-chart = the existing service path
  (wasm upgrade I7 invisible). Chip: idle→checking→ok(warn n)→error(n); guarantees popover
  reads static flags. Errors NEVER escape to the chart (all calls guarded).
- Headless-testable core: the controller takes an injected `bridge` (register/add/update/
  remove) — unit-test the state machine with a fake bridge; real bridge = e2e.

### M-doc — doc-data.ts (+ additive catalog exports in infer.ts)
- Additive, tested exports in `infer.ts`: namespace surface (roots + members + param specs) —
  same pattern as `BUILTIN_PARAM_SPECS` (P4-A F2 precedent). Nothing else in sealed files.
- `DocRecord` = §10.5 schema; prose authored (FR primary, EN secondary), signatures DERIVED.
- Anti-drift lint AS TEST: coverage (every BUILTIN_NAME + namespace member + HOST_REF_NAME +
  keyword head) · params parity (length/opt vs BUILTIN_PARAM_SPECS) · every example parses +
  infers 0 errors. `doc-render.ts` = one card renderer (hover ∪ completion info ∪ signature).

### M-ide — hover/diagnostics/inlays (thin plumbing over H1+M-doc)
- hover: token → binding kind+`approx` hedge / doc card / kind line; keyboard-friendly.
- diagnostics: CM linter mapping + `renderMessage` code chip + actions from H1 fixes;
  NOVICE register = shell-level presentation filter (defer warnings until first green).
- inlays: `⟦kind⟧` widget after top-level binds, toggleable (compartment).

### M-shell — the dock (Pine paradigm) + persistence
- Non-modal bottom dock on chart page: drag-resize (pointer + CSS var), maximize, Esc-close,
  ARIA region, reduced-motion, JetBrains Mono→ui-monospace stack, tokens.css palette.
- `script-store.ts` over a KV seam (get/put/delete/list): IDB adapter (~60 lines, versioned
  schema v1 `s:<id>` records + `h:<id>` history ring ≤20 coalesced 30 s) + memory adapter
  (unit tests); autosave debounce 400 ms; import/export `.flux`.
- `editor-core.ts` assembles: line numbers, history, indentOnInput, bracketMatching,
  closeBrackets, autocompletion, lint gutter, fold gutter, search keymap, flux language +
  overlay + hover + signature + inlays + theme. `editor-shell.ts` = tabs/list/rename/actions.
- Chart wiring: `chart-boot.ts` onFluxPanel → lazy `editor-shell.ts` (`window.FluxEditor`);
  toolbar item relabelled "Éditeur Flux"; **drop `flux-panel.ts` + its test** (replaced);
  CSS ships like flux-panel's did (check how, replicate).
- e2e importmap needs: @codemirror/{state,view,language,autocomplete,lint,commands,search},
  @lezer/{common,lr,highlight}, style-mod, w3c-keyname, crelt.

### Session log (VERIFIED — one line per real commit)
- 2026-07-12 M0 (`9d96561fe`) worktree + CM6 deps + handoff.
- 2026-07-12 M1 built (`cafea6f3f`) flux-language.ts + 7 tests. Lessons: anonymous literal
  tokens have NO lezer nodes (operator styling → H3 overlay); headless `syntaxTree(state)` is
  a PARTIAL parse (empty viewport) → unit-test foldNodeProp functions, not `foldable()`.
- 2026-07-13 **Opus takeover.** Verified only M0+M1 real; deleted the prior agent's fictional
  H1–M-e2e log (8 non-existent commits). Adopting §8 2-streak rigor. Sealing M1 first.
- 2026-07-16 **Rebase → origin `80fc82279`** (P3 CANVAS partially landed upstream; P4 not started
  — owner: NOT blocking; the editor consumes the CURRENT sealed lang surface via derived exports,
  1214 flux tests green post-rebase). Integration: my duplicate `NAMESPACE_NAMES` export DELETED
  (upstream shipped `NAMESPACE_NAMES`/`NAMESPACE_MEMBER_NAMES`/`NAMESPACE_PARAM_SPECS` — same
  projection; editor consumes upstream, delta on infer.ts = the 1 derived export below);
  M1 amended: `test` keyword (ReservedStmt, P3) styled — caught by the anti-drift test 94→95
  exactly as designed; anchored probe re-based (`math.round` → 1 param upstream).
- 2026-07-16 **H1 SEALED** (`8d008e8dd`, R-F self + R-G agent CLEAN, byte-identical). Seal trail —
  5 real defects found+fixed across rounds (each by a DIFFERENT lens):
  - R-A (self, probe): `identNameSpan` matched `de` inside `def` → whole-word boundaries.
  - R-B (agent, MAJOR): `acceptsTag` sort-equality contradicted the lattice — LIT wrongly filtered
    from signal/level slots (count/renko accept literals); `level≡dim` over-accepted price/volume.
    Fix = TAG_TARGETS routed through `leq`. Ground truth RE-PROVEN post-P3/P4.
  - R-C (agent, MAJOR): call-position ErrUnbound spans the WHOLE CallExpr → did-you-mean replaced
    `x = e()` with `x = ema` (source CORRUPTION) and silent-missed `smaa(close,5)`. Fix = trim
    compare+replace span to the leading ident-path. + canvas host refs in scope
    (`HOST_REF_CANVAS_NAMES`, additive derived export in infer.ts, anti-seconde-vérité doctrine).
  - R-D (self, probe): `math.lg(x)` had NO fix — flat `ns.member` names added to scope (upstream
    export made for exactly this; the dot cost keeps bare typos from cross-matching).
  - R-E (agent, MINOR): record-destructure binds (`{upper, lower} = bollinger(close)`) missing
    from `bindings` → per-field kinds mirrored from the value's record kind (⊤ on absent).
  - R-G final agent round: 0 findings (fixes[].diagIndex vs sorted array, kindIndex determinism,
    doc-comment truthfulness, 25k destructure fuzz — all held). 21 tests; flux 1214/0; tsc 0.
  - **★ Lessons:** (1) an infer diagnostic's span is the NODE it was stamped on, never assume
    "the identifier" — read the emitting site; (2) sort-equality vs lattice `leq` is a recurring
    false-negative class — the lattice is the only judge of acceptance; (3) derived exports in
    infer.ts (HOST_REF_CANVAS_NAMES pattern) are the sanctioned way to widen editor scope.
- 2026-07-16 **H2 SEALED** (`1b64b9a73`, R-D self + R-E agent CLEAN). Built: `completions.ts`
  (textContextAt live-scanner + completionsAt : membre par nom/kind, UFCS acceptsKind, namespace,
  tête-de-statement, boost par param actif, dedupe) + `signature-help.ts` (signatureAt pur :
  builtin/ns/def-utilisateur, overflow ; StateField+tooltip+Échap CM6). Seal trail:
  - R-A (self): repli kindAt pour récepteur non-top-level (`def band(s) = s.em|`).
  - R-B (agent, CRITICAL+MAJOR): (1) `x = toString(` → lookup HÉRITÉ d'Object.prototype sur les
    2 tables PARAM_SPECS (prototype normal) → `specs.map` JETAIT dans le StateField CM6. Racine =
    null-proto à la source (infer.ts) + ceinture Array.isArray aux frontières user-text.
    (2) chaînes traitées multi-lignes → un `"` ouvert supprimait TOUT le reste du fichier ; fix =
    stop-\n dans les DEUX scanners + le jumeau scellé `callContextAt` (amendement H1, test-locké).
  - R-C (agent, MINOR): ma prémisse « le lexer échoue au \n même échappé » était FAUSSE (scanFrag
    `i += 2` inconditionnel — une chaîne `\⏎` TERMINÉE = token multi-ligne valide). Comportement
    gardé (le bon compromis : refléter la RÉCUPÉRATION du lexer en frappe) ; commentaires corrigés.
  - R-E final: comments-vs-lexer 100 % vrais ; 2.1M positions différentielles twin-scanners = 0
    désaccord ; leak-oracle : le bug « suppress-rest-of-file » ne peut PAS régresser.
  - **★ Lessons:** (4bis) toute table keyée par NOM consultée avec du TEXTE UTILISATEUR doit être
    null-prototype + ceinture Array.isArray (la classe anti-prototype mord à CHAQUE frontière) ;
    (7) vérifier le LEXER SOURCE avant d'affirmer sa sémantique dans un commentaire — une prémisse
    fausse est un défaut au même titre qu'un bug.
  - **Registre des DIFFÉRÉS (audit §8.5)** : `input(` sans signature (forme grammaire → carte
    M-doc) · méta-clés d'input (`title:`) non complétées (M-doc/M-ide) · intérieur des
    INTERPOLATIONS `"hi {ema(|` invisible aux scanners (omission SÛRE — jamais une fausse
    complétion ; enhancement futur) · complétion des params de def dans un corps NON instancié
    (l'infer n'annote pas un def jamais appelé) · segments PropPath sans spans AST (peinture
    sémantique H3 les saute).
- 2026-07-16 **H3 SEALED** (`7f5ab04f1`, R-C self + R-D agent CLEAN). Built: `semantic-tokens.ts`
  — walker AST exhaustif (gardes never), contrat M1 FERMÉ (bind/def-fn/call/field/ns/ctor +
  variables liées de motif + clés record/with/prop), familles fxe-k-<fam> sur les références
  (kindFamily), opérateurs lezer-anonymes (gap masqué des commentaires — aligné gapScan du
  lowerer), ViewPlugin generation-checked. Trail : R-A self (vars de motif + clés oubliées) ;
  R-B agent (MINOR : « close // c ⏎ + open » peignait « // » en fxe-op — masking iso-longueur) ;
  R-D final : 32 fichiers corpus = 0 mismatch famille-vs-infer, perfs 0,42 ms/200 stmts,
  InterpStr = spans disjoints (pas de double-peinture), App/Repr heads = keywords intouchés.
  **★ Lessons:** (8) re-dériver un span du source BRUT quand le lowerer a une règle (gapScan)
  = seconde-vérité — copier sa règle ; (9) une sonde de test d'1 lettre matche DANS les mots
  (r∈rsi) — noms de sonde uniques. **Différés +:** enrichissement du ref d'opérande d'horloge
  (`close@c` — pas de span AST, précédent Tween-segments) ; segments PropPath (déjà noté).
- 2026-07-16 **H4 SEALED** (`29969e382`, R-G self [mutation-proof mécanique] + R-H agent CLEAN).
  Built: `preview.ts` — contrôleur headless (bridge+horloge injectés) : idle 120 ms generation-
  checked ; même set de types = update IN-PLACE zéro churn ; diff minimal sinon ; erreur/refus =
  dernière-valide + chip stale ; addToChart commit qui REMPLACE la preview + annule le tick en
  vol ; dispose TERMINAL sur les 3 entrées ; skippedCount surfacé (parité panel) ; **rollback
  TRANSACTIONNEL des adds partiels** (MAJOR R-D : addInstance jette en plein multi-type — cas
  réel unsupportedOn — la 1re instance restait orpheline à jamais). Trail : R-A self (commit-
  pendant-checking double affichage + dispose terminal) ; R-B agent (3 MINORs : chemins
  EXPLICITES flush/addToChart non gardés) ; R-D agent (MAJOR rollback + skipped) ; R-F agent
  (test-gap : mutant rollback-trop-large survivait — verrou conservée-survit + kill prouvé
  mécaniquement). Walks aléatoires : 3600 ops (bridge sain) + 6400 ops (bridge HOSTILE reg 15 %/
  add 25 % de throws) = 0 throw, 0 orpheline. 17 tests.
  **★ Lessons:** (10) un état machine à entrées multiples : énumérer les gardes par ENTRÉE
  (timer/flush/commit/dispose — R-A n'avait gardé que le timer) ; (11) tout add multi-étapes
  vers une ressource externe = ROLLBACK des partiels (l'orpheline est invisible aux tests
  1-type) ; (12) un oracle de fuzz doit modéliser les throws du FAKE (rm-boom = faux positifs).
- 2026-07-16 **M-doc SEALED** (R-C self + R-D agent CLEAN). 219 fiches doc-as-data §10.5 (135
  builtins + 41 ns + 17 host + 26 mots-clés) FR/EN, params nommés parité-gatée, exemples
  RUNNABLES gate-analysés, renderer unique (signature DÉRIVÉE). Remplissage de masse DÉLÉGUÉ
  (agent) sous gate machine 11-tests, puis 2 ROUNDS DE DOMAINE (agents, 100 % du catalogue vs
  dag.ts/kernels) : 7 défauts de contenu fixés — coppock ordre-params [dag:3077], dpo prix-
  décalé [dag:2956], returns log-only [dag:4184], massIndex EMA² [volatility:280], trio
  échelles couleur hsl/hsla/rgba (s,l,a ∈ [0,1], clamps color-value:66-82). R-D final :
  0 collision docOf sur 219 noms, XSS-safe (textContent only), typographie cohérente.
  **★ Lessons:** (13) un gate STRUCTUREL ne voit pas les défauts de CONTENU — le sceau d'une
  doc = gate machine + revue de DOMAINE contre le code moteur (les 7 défauts étaient tous
  gate-invisibles) ; (14) les défauts arrivent par CLASSE (échelles couleur ×3) — après un
  finding, balayer sa classe entière.
- 2026-07-16 **M-ide SEALED** (`5f2d32486`, R-A agent CLEAN 1er coup + R-B self sweep CLEAN).
  Built: `ide-extensions.ts` — hoverDataAt (binding > doc [chemin ns.membre] > kind ; hedge
  approx ; kind gaté source-fraîche, doc par NOM), lintDiagnostics (code en chip, spans clampés
  — diag à EOF élargi vers l'ARRIÈRE [bug attrapé par mes tests], actions = quick-fixes H1),
  kindInlayMarks (⟦kind⟧ par bind top-level, widget aria-hidden, compartiment toggle). 11 tests.
  Gotcha : node strip-only refuse les param-properties TS ; showKind rend osc(0,100) sans espace.
- 2026-07-16 **M-shell + M-e2e SEALED** (`346c48c73`, R-D self + R-E agent CLEAN). Built :
  script-store (KV mémoire+IDB v1, historique par ÉPOQUE, verrou de séquence), editor-core
  (façade d'analyse sync-init + push différé pendant complétion pending), editor-shell (dock
  non-modal, gestionnaire §10.3, chip preview, bridge réel, window.FluxEditor), CSS palette
  complète, flux-panel SUPPRIMÉ, e2e 17/17 réels (dock + IDE kind-aware + add-to-chart).
  Trail : R-A agent (3 MINORs : create seq-race double-clic, chip errorCount, max-height) ;
  R-C agent (**MAJOR raté par 2 rounds : hijack cross-script** — le timer d'autosave lit
  currentId EN LIVE ⇒ éditer A puis basculer écrivait A DANS B ; fix = flushSave en tête
  d'openScript, mutation-prouvé). 2 fixes d'intégration CM6 découverts UNIQUEMENT à l'e2e :
  analyse sync-init (frappe continue l'affamait → complétion null) + push différé (le
  dispatch tuait la requête d'activateOnTyping en vol).
  **★ Lessons:** (15) tout timer différé qui lit un id/état EN LIVE au tir = classe hijack —
  capturer à l'armement OU flusher avant chaque mutation de l'état lu ; (16) les intégrations
  CM6 (activation de complétion, timing des dispatches) ne se prouvent QU'EN vrai navigateur —
  jsdom ment par omission ; (17) serveur zombie d'un AUTRE worktree sur le port partagé =
  404 fantômes (lsof kill avant tout débogage e2e) ; (18) tester par le VRAI chemin UI (mon
  premier repro bypassait refreshList et ne mordait pas).
- 2026-07-13 **M1 SEALED** (`35e4d8e90`, R-C agent + R-D self CLEAN on byte-identical). Two real
  defect CLASSES caught & fixed during the seal (both = mis-coloring a REFERENCE as a DEFINITION,
  because Flux reuses `Ident` for both positions and Lezer inlines the expr rules ⇒ value idents
  become direct children):
  - R-A (self): `BindStmt/DefStmt/FieldAssign/PropEntry/MemberExpr/SafeNav/BlockBind/CtorPat` `/Ident`.
  - R-B (agent, caught an R-A **false-negative**): `CallExpr/Ident` also painted ARGS `fxe-call`;
    `PropPath` receiver; `TypeDecl` params; + missing multi-line call indent.
  - **★ Lesson (gravé): probe in a VALID statement context (`x = f(a)`), never a bare fragment
    (`f(a)` alone parses DEGRADED and lied `fxe-ident`).** R-A "verified" on a bad fragment.
  - Fix = syntactic layer keeps ONLY single-direct-Ident positions; everything else → H3 overlay.
  - 10 tests (matrix EXACT-class · anti-false-positive ·6 · anti-drift 94 reserved words machine-
    checked · metamorphic · indent · fold). Gates: `test:flux` + `check:fast` + `lint:purity` green.
  - **⚠ DEFERRED TO H3 (tracked open item — the semantic overlay MUST paint these from the AST,
    their classes are reserved in CSS):** bind names (`BindStmt.name`), def names (`DefStmt.name`),
    call callees (`CallExpr.callee` → `fxe-call`), member/safe-nav fields (`.field` → `fxe-field`),
    prop-path receivers, type names+params, pattern ctors + bound vars. H3 is where richness returns.

## 8. Rigor protocol (owner directive 2026-07-13 — "full rigor, 2-streak seal each step")

Every step is **2-STREAK SEALED** before its successor starts:
1. **Build** SOTA design + **exhaustive tests** (data-driven matrix + ≥1 metamorphic law —
   [[feedback_exhaustive_metamorphic_tests]]); tests must BITE (a mutation-style thought per
   assertion: what wrong code would still pass?).
2. **Round A** = deep self-adversarial review — enumerate concrete attack angles (edge cases,
   API misuse, spec conformance, off-by-one, error-tolerance on broken input, does-the-test-
   actually-fail-on-a-bug). Verify EACH in source. Fix every real finding NOW
   ([[feedback_fix_now_never_defer]]); a defer needs a NAMED real blocker.
3. **Round B** = INDEPENDENT agent review (fresh eyes, general-purpose Opus-class, reads the
   module + tests + relevant sealed seams). Verify each finding in source; drop manufactured
   nits with justification; fix real ones.
4. **Streak rule:** a round with 0 real findings = CLEAN. **2 consecutive CLEAN on byte-
   identical code = SEALED.** ANY fix resets the streak (the fix itself must be reviewed).
5. **Deferred-item audit after each step** ([[feedback_deferred_audit_after_each_pass]]): list
   anything punted; solve-now if solvable, else record as a NAMED open item here.
6. Commit per step; handoff (this file) updated per step so an interrupt loses nothing.


## 9. PHASE M8 — « TOUT FINIR » (owner 2026-07-16 : « absolument tout, rien de déféré, 2-streak à chaque fois »)

> **Directive owner verbatim :** vider TOUT le registre des différés. Chaque item = un milestone
> avec le protocole §8 COMPLET (build + tests exhaustifs matrice/métamorphique → rounds adverses
> self+agent → 2 CLEAN consécutifs byte-identiques = SEALED → commit + handoff). Fix-now sur
> tout finding. Même worktree, même branche `flux-editor` (mergée dans game-draft à `d9b6c93af`
> — la branche CONTINUE ; re-merge sur GO owner en fin de phase, même recette fetch-check-ff).

### Ordre (durs d'abord) + DEEP PLANS

**P1-sliders — ✅ SEALED `b79477671` (R-E self + R-F agent CLEAN).** Réponse à la question du
plan : l'ordre analysis.inputs ≢ inputIds (un input dans un def instancié N fois = 1 site
source pour N clés — les ordres ne PEUVENT pas s'aligner) ⇒ **join par SPAN exact** (nœud
AST ≡ nœud DAG, prouvé + gravé en test). Identité à travers les éditions = span mappé CM6 ;
bornes du slider = le REGISTRE (effectives : implicitLenHi, step 1|0.01). Leçons : (1) la
classe « clé cfg morte post-renumérotage » a DEUX portes — l'accumulation du cfg d'instance
conservée (fix = ré-application snapshot COMPLET `fullCfgOf`, le no-op guard chart absorbe)
ET le transport pendingPatch débouncé (fix = purge au rebuild — la valeur vit dans le knob,
l'héritage la porte) ; (2) un binding INUTILISÉ ne crée aucun nœud DAG (ordre de création =
ordre d'USAGE dans les sinks — les scénarios de renumérotage doivent utiliser l'input) ;
(3) multi-changes CM6 = coords du doc d'ORIGINE ; (4) vérifier les classes CSS existantes
avant d'en créer (`fxe-param` = token M1) ; (5) jsdom : stubber Range.getClientRects sinon
le cycle de mesure CM6 jette en rAF (uncaught qui poisonne des tests au hasard).
Plan d'origine (référence) :
- SEAMS PROUVÉS : `ChartPage.updateInstance(key, patch)` (chart/index.ts:1285, no-op si valeur
  clampée égale) ; les inputs d'un def flux = clés cfg **`'k' + inputId`** (indicator.ts:322/428,
  `FluxDefMeta.inputIds`) ; `analysis.inputs` (H1) donne spans+def/lo/hi. À VÉRIFIER à l'impl :
  l'ordre `analysis.inputs` (tri par from) ≡ l'ordre `inputIds` du register (probablement ordre
  de rencontre du walker — PROUVER par test, sinon mapper par position source via la Map nodes).
- BUILD : `params-overlay.ts` — (a) panneau latéral du dock listant `analysis.inputs` avec
  slider (lo..hi, step dérivé) + valeur ; (b) marqueurs inline CM6 (widget après chaque span
  input, cliquable → focus panneau) ; (c) drag → `preview` gagne `updateParams(inputIdx, val)`
  → bridge.updateInstance(instanceId, {['k'+id]: val}) sur TOUTES les instances de preview —
  JAMAIS de re-register (le point du H3 : re-run advance, 0 recompile) ; (d) **« Bake default »**
  = édition de texte remplaçant le littéral défaut (via le span analysis.inputs — dispatch CM6,
  1 undo) ; (e) le commit addToChart transmet les valeurs tunées en cfg d'instance.
- PIÈGES : input STRUCTUREL (clock/enum) = recompile → détecter (le register échoue-t-il sur
  cfg ? non — knob simple seulement v1, les inputs H1 sont tous numériques) ; drag = updates
  RAPIDES → debounce léger (~30 ms) + le no-op guard chart absorbe ; instance de preview
  remplacée (diff de types) → ré-appliquer les params courants après add.
- TESTS : matrice mapping ordre inputs↔ids (mutation-prouvé) ; updateParams → patch exact ;
  bake = édition exacte + undo 1-coup ; params ré-appliqués post-diff ; e2e : drag slider →
  la courbe bouge SANS recompile (compter register calls), bake réécrit la source.

**P2-probe — ✅ SEALED `22309eb4c` (R-C self + R-D agent CLEAN, fixes mutation-prouvés).**
Leçons : (1) les NOMS de séries sont dérivés de PRÉSENTATION (`plot ema(…)` → colonne 'v',
`plot x` → 'x') — le join binding→colonne doit être STRUCTUREL : span de sink
(def.fluxMeta.dag.sinks[sinkIdx] ≡ span du PlotStmt, colonne j ↔ exprs[j]) ; (2) TROIS bugs
produit préexistants exposés par la sonde et fixés : hot-swap d'un def sous le même type
INVISIBLE aux deux diffs moteur (sig client + cfgKey cœur → __regSeq stampé au register,
REG_SEQ_OF dans les deux) ; invalidate() seul ne PLANIFIE aucun render (page inerte = miroir
jamais rafraîchi → recette invalidate+resize, la même que chartRepaintOf) ; un dispatch CM6
sans garde completion-pending TUE la complétion en vol (la sonde notifie en continu —
refreshInlays ET buildMarks gardés) ; (3) readAt = LEARN-FIRST (apprendre n par un pull
barre 0 sur les DEUX chemins, clamp autoritaire + write-back du sticky) — jamais clamper
contre un n périmé/nul ; (4) grep « Binary file matches » = SIGNAL RÉEL : 3 octets NUL
incrustés par un Write dans un template literal (set/get concordaient par le MÊME NUL —
masqué jusqu'à une greffe ASCII) ; (5) l'archéologie e2e efficace = monkey-patcher le membre
ChartPageInternal pour tracer les appels réels.
Plan d'origine (référence) :
- SEAM PROUVÉ : `engine.values([0, n-1])` = séries PAR-NŒUD byte-identiques au precompute
  (engine-core.ts:10). Chemin d'accès éditeur : l'instance de preview vit chart-side —
  exposer une lecture par le bridge : `bridge.readSeries?(instanceId) → {names, values}` ;
  côté réel = Indicators/instances API (VÉRIFIER : `instSeriesKey(key, name)` + IND map,
  engine-core.ts:10 — sinon passer par window.ChartPageInternal patron barColorsForTest).
- BUILD : `probe.ts` — (a) barre du curseur = crosshair chart (événement ? VÉRIFIER
  api.subscribe('crosshair'|équiv) ; repli v1 = DERNIÈRE barre + un champ numérique de barre
  dans le dock) ; (b) inlays étendus : `⟦kind · −12.3⟧` (M-ide kindInlayMarks gagne la valeur
  du binding à la barre B — mapping binding→série par seriesNames/sinks) ; (c) hover binding =
  + valeur ; (d) data-jump v1 : « aller à la prochaine barre où <binding> est vrai » (scan de
  la série côté bridge) ; (e) step ±1 barre (boutons).
- TESTS : fake-bridge readSeries ; valeurs exactes sur programme golden (rsi connu) ;
  métamorphique translation ; e2e : la valeur affichée == la valeur du crosshair chart.

**P3-formatter — ✅ SEALED `0b489b25e` (R-J self + R-K agent CLEAN).** Leçons : (1) le
scanner doit MIRORER le lexer source à l'octet (numériques SUFFIXÉS `1.50d`/`40/s`/`200
bars`-avec-espace-interne, interpolations imbriquées, CapRef positionnel) — toute divergence
casse parse-ISO ; (2) la classification opérande/valeur des mots-clés = denylist deux
classes (connecteurs PARTOUT ∈ CONT/PENDING_WORDS du lexer ; têtes de statement SEULEMENT en
tête de ligne/`;` — flag `head` au scan) ; (3) les LOIS machine (idempotence, parse-ISO
tree-shape, commentaires comptés+contenus, no-op-sur-erreur) attrapent les vrais bugs mais
PAS la canonicité — la matrice CANON + l'ancrage aux fixtures normatives du corpus sont la
2e jambe obligatoire ; (4) tsc : les assignations en CLOSURE sont invisibles au CFA — un
const hérite du type narrowé de l'initialiseur malgré l'annotation (assertion nécessaire) ;
(5) l'anti-echo post-commit doit être FENÊTRÉ (one-shot non borné = avale une re-frappe
identique à froid) ; (6) e2e cross-session : TOUJOURS `PORT_AUDIO_TESTS` dédié par worktree
— deux sessions sur :4570 se tuent mutuellement le serveur (les « flakes » P1/P2 étaient ça).
Plan d'origine (référence) :
- DESIGN : pretty-printer sur le **CST Lezer** (PAS l'AST — les commentaires !) : re-émettre
  les tokens avec règles fixes (espaces autour ops binaires, après virgules, indentation
  blocs = 2, lignes vides max 1, props de bloc alignées simples). Commentaires = attachés au
  token précédent/ligne. AUCUNE décision configurable (zéro bikeshed).
- LOIS (tests-machine, non négociables) : (1) **idempotence** format∘format = format ;
  (2) **préservation sémantique** : parse(format(x)) arbre ISO-shape à parse(x) (comparer
  les arbres nœud-à-nœud hors positions) + 0 erreur introduite ; (3) commentaires TOUS
  préservés (compte + contenu) ; (4) le corpus .flux entier round-trip.
- BUILD : `formatter.ts` (pur, testable node) + action palette/bouton + format-on-save
  (option store). Sur sélection = hors-scope v1 du gofmt (tout-fichier seulement).

**P4-cone — ✅ SEALED `f5b022d07` (R-G self + R-H agent CLEAN).** Leçons : (1) la classe
« résolution par NOM-CHAÎNE hors nœuds Ident » avait CINQ portes (clock {tag:'ref'}, type
{tag:'name'} sous la clé `.kind` que la marche sautait, patterns {tag:'ctor'}/{tag:'bind'},
field UFCS en position callee) — un modèle de références n'est jamais « les Idents » : la
méthode définitive = TABLE D'ÉNUMÉRATION exhaustive des sites de résolution d'infer (40),
chacun mappé sur un prédicat du walker, gravée en commentaire ; (2) un GATE (re-analyze
avant register) transforme les bugs de correction en bugs d'UX — ce sont les LOIS testées
(L1) qui les exposent, pas le crash ; (3) les erreurs zéro-largeur attachent INCLUSIVEMENT
(un fragment `def f(` n'émet qu'un point PILE à la fin du stmt) ; (4) générateur à ORACLE
EXACT ≫ mutation de corpus quand le corpus est des démos chaînées serrées (tout-null) — et
le sous-langage de l'oracle doit s'étendre PAR PORTE (familles clock/type) ; (5) le skip
cône-inchangé (lastShown) évite un re-register par frappe dans le statement déjà cassé.
Plan d'origine (référence) :
- SPEC : en erreur, évaluer le cône typable de l'édition (nœuds en erreur = « — ») ; la
  dernière-valide ne s'affiche QUE si le cône est vide.
- APPROCHE HONNÊTE (approximation statement-level, documentée comme telle) : sur analysis
  DIRTY, construire la SOURCE-CÔNE = les statements top-level SANS erreur (filtrage par spans
  des diagnostics) + re-register '__preview' avec ; si 0 statement présentable → repli
  dernière-valide (l'actuel). Les bindings cassés disparaissent du chart (≈ « — »).
- PIÈGES : un statement valide qui RÉFÉRENCE un binding cassé → le cône doit le retirer
  aussi (fermeture transitive par les bindings — l'analysis a les noms ; itérer jusqu'au
  point fixe) ; ne JAMAIS register une source qui ré-échoue (gate : re-analyze le cône,
  s'il a des erreurs → repli).
- TESTS : matrice (erreur en tête/milieu/fin ; dépendances transitives ; tout-cassé → repli ;
  réparation → retour complet) ; e2e : casser 1 plot sur 2 → l'autre reste affiché.

**P5-worker — ✅ SEALED `6a6c426d2` (R-C self + R-D agent CLEAN ; trail R-A/R-B + 2 NITs tests).**
Réponses aux questions du plan : (a) AUCUN consommateur d'`analysis.tree` (grep : seul
lang-service le produit) ⇒ le split est « exclure du transfert + getter PARESSEUX non-énumérable
main-side » (contrat de type intact, zéro parse par frappe, 1 parse au 1er accès si un
consommateur naît) ; (b) `program` (AST) est 100 % POJO clonable (aucun parent-pointer, aucune
fonction) et l'aliasing des Kind n'a AUCUN consommateur par identité (prouvé R-B). Leçons :
(1) la clone structurée V8/HTML préserve BRUT les clés à valeur `undefined`, ±Infinity et
l'aliasing — l'oracle deepStrictEqual SANS normalisation tient (prouvé worker_threads réel ;
JSON aurait menti sur ±Infinity) ; (2) realm Worker = PAS d'importmap — un graphe worker à
bare specifiers se bundle PARTOUT : prod = TIER_A_WORKERS, dev/e2e = bundle à la volée au
dev-serveur (`WORKER_BUNDLE_SOURCES`, lockstep commenté) ; (3) un wrapper worker SANS top-level
await n'a pas besoin de la bufferisation de flux-compiler-worker (la file du port n'est
délivrée qu'après l'évaluation atomique du module) — imports statiques + garde
`typeof document === 'undefined'` (jsdom : self ≡ window) ; (4) autorité de péremption UNIQUE :
le client livre TOUTE réponse bien formée, editor-core seul juge (myGen ≡ gen) — un client qui
trierait aussi = seconde vérité ; latest-wins au client ⇒ zéro backlog worker ; (5)
lang-worker.ts vit dans le programme tsc MAIN (idiome declare-const-self, précédent
flux-compiler-worker) et ne PEUT PAS aller dans tsconfig.worker.json — le garde
`typeof document` y est TS2584 (prouvé R-D par listFiles + probe webworker) ; (6) la mort du
worker re-analyse le doc courant en sync (SANS PERTE — republication idempotente au pire) et
le mode ne remonte JAMAIS en worker (définitif, simple, prévisible).
Plan d'origine (référence) :
- **PREMIER GESTE : lire `src/flux/display/flux-compiler-worker.ts`** + comment flux-service
  le spawne (`workerTransport`, `new URL('./flux-compiler-worker.ts', import.meta.url)`,
  type module) + build.mjs `TIER_A_WORKERS` + comment l'e2e le sert AUJOURD'HUI — ce worker
  importe TOUT le graphe lang (parser compris, donc le bare specifier `@lezer/lr`) et tourne
  déjà en e2e : P5 HÉRITE de sa recette, ne rien réinventer.
- **Sérialisation** : transférer Analysis MOINS `tree` (Lezer, non-clonable) ; `program`
  (AST POJO) EST clonable et nécessaire main-side (cône/sonde/signature). AVANT de coder :
  grep qui consomme `analysis.tree` (probablement personne d'essentiel — la complétion
  scanne le TEXTE). La façade D3 d'editor-core est le SEUL point de remplacement (l'API
  getAnalysis ne change pas ; consommateurs déjà staleness-tolérants par gates source≡doc).
- **Repli sync obligatoire** (worker mort/absent/node) — patron indicator-engine (sync
  toujours présent + oracle d'équivalence).
- **LOIS du sceau** : worker ≡ sync BYTE-IDENTIQUE sur le corpus (round-trip worker_threads
  node) ; générations croisées (réponse périmée ignorée) ; mort du worker → repli sans perte ;
  e2e frappe → diagnostics arrivent (worker ON).
- ⚠ e2e : TOUJOURS `PORT_AUDIO_TESTS` dédié (jamais :4570 partagé — sessions concurrentes).
- DESIGN : `lang-worker.ts` (Worker) reçoit {gen, source} → analyze → renvoie l'Analysis
  SÉRIALISÉE (le POJO passe structured-clone SAUF tree/program : les exclure du transfert et
  les RECONSTRUIRE côté main [parse Lezer main-thread déjà là] OU transférer un sous-set
  {diagnostics, fixes, bindings, kindIndex, inputs, summary, maxLen} + garder tree/program
  main-side via un parse local — c'est le split spec : « le main garde le parse Lezer »).
  editor-core : la façade devient async-capable (le getAnalysis rend le dernier POJO reçu,
  generation-checked) — l'API NE CHANGE PAS (le point du seam D3).
- ATTENTION build : nouveau worker = entrée TIER_A_WORKERS (build.mjs) + exclusion précache ?
  (suivre le patron mw-worker-browser) ; e2e importmap n'aide PAS un Worker classique →
  bundler le worker pour le dev-serveur OU new Worker(URL type module) avec importmap ? Les
  Workers module n'héritent PAS de l'importmap → le worker doit être SANS bare specifiers
  (le graphe lang/ l'est déjà — parse.ts est browser-safe ; VÉRIFIER qu'analyze n'importe
  aucun @codemirror — lang-service importe @lezer/common types only? il importe Tree TYPE
  only ✓ effacé au strip ; les imports RUNTIME de lang-service = lang/* purs ✓).
- TESTS : node worker_threads round-trip (mêmes résultats que sync sur corpus) ; générations
  croisées (réponse périmée ignorée) ; e2e : frappe → diagnostics arrivent (mode worker ON).

**P6-palette+leçons — ✅ SEALED `5b07ba2e4` (R-E self + R-F agent CLEAN ; trail R-A/R-B/R-D).**
Décisions d'impl (vs plan) : « par catégorie doc-data » = les 4 TABLES (builtins/namespaces/
host-refs/keywords) — une action « Exemple (cat) : nom » par fiche à `example`, le fuzzy est
le chemin (cap rendu 40) ; leçons ENRICHIES d'`expects{name,k}` (les asserts seuls ne
discriminent PAS le kind — `r <= 100` typecheck pour tout numérique ; l'attente lie l'objectif
au système de kinds) + `requiresPlot` ; juge SYNC main-thread assumé (docs minuscules, cadence
d'analyse, panneau ouvert seulement) ; « basculer worker » = `setLangWorker(on)` core (sans
perte, les deux sens re-analysent). Leçons durables : (1) ⌘K était DÉJÀ lié par la page chart
(ind-picker, handler document) — un raccourci de dock DOIT stopPropagation ; découvert à l'e2e
RÉEL (activeElement=ind-picker__search), invisible en jsdom ; (2) fuzzy français = repli
d'accents OBLIGATOIRE (NFD∖\\p{Diacritic}, les DEUX côtés — « def »→« définition ») ; (3) le
gate anti-dérive golden/départ est LA loi des leçons (le langage évolue → le test casse avant
l'utilisateur) ; (4) empilement dock : .cm-tooltip = z-index 500 — tout overlay de dock vise
AU-DESSUS (palette 600) et FERME les popovers concurrents à l'ouverture ; (5) e2e sous charge :
après une frappe qui RE-REQUÊTE la complétion, Enter attend completionStatus 'active' SETTLED
(import du module via l'importmap de la PAGE = même instance) ; fermer le dock par ✕ dans les
tests (complétion+signature consomment chacun un Échap) ; (6) sub-seuil R-F : .fxe-doc-pop
z:32 < tooltips 500 (cosmétique UNPROVEN) → amendé post-sceau à 550, re-validation aux rounds
P7 (patron M1).
Plan d'origine (référence) :
- BUILD : `palette.ts` — actions : formater, toggle inlays, nouveau script, renommer,
  exporter, insérer un exemple (par catégorie doc-data), ouvrir la doc du symbole sous le
  curseur, aller au def (gd), basculer worker. Fuzzy simple (sous-séquence). ⌘K/Ctrl+K.
- LEÇONS : format = {titre, énoncé, source de départ, assert caché} ; l'assert est APPENDU
  à la source avant analyze/preview (invisible à l'utilisateur v1 simple : un panneau
  « Leçon » avec ✓/✗ lu du diagnostic assert) ; 3 leçons de démo (RSI borné, croisement,
  bandes). VÉRIFIER : assert est-il évalué par l'infer statiquement ou runtime ? (grammaire
  AssertStmt ✓ infer le type ; l'évaluation runtime = engine — v1 : ✓ = compile-green du
  golden, comme §10.3 le décrit « passe par le chemin golden »).
- TESTS : actions dispatchées (fake) ; fuzzy ; leçon ✓/✗ ; e2e ⌘K → formater.

**P7-novice — ✅ SEALED `13e044ca4` (R-C self + R-D agent CLEAN ; trail R-A/R-B).**
Décision de SÉMANTIQUE (vs plan-lettre, fidèle à l'intention design « le jour 1 ne montre
jamais un mur de nags ») : les scripts sont SEEDÉS VERTS (`plot ema(close, 20)`) — un flip au
« 1er ok » mourrait 120 ms après l'ouverture ; le flip exige donc analyse VERTE ∧ source ≠
`loadedSource` (posée aux setSource PROGRAMMATIQUES : openScript, chargement de leçon — le
format() d'un seed est no-op car le seed est canonique). Leçons durables : (1) ★ CM6
`forceLinting` ne re-consulte PAS la source lint — il exécute le run PENDING en avance et son
dispatch ASYNC écrase les poussées sync de la même tick ⇒ toute POLITIQUE d'affichage pousse
`setDiagnostics` DIRECT (pushLint, producteur unique) ; la passe doc-change du plugin (délai
150 > debounce 120, l'ordre D3) reste et re-produit la même liste (idempotent) ; (2) tout le
lint (squiggle/gutter/tooltip/panel F8) sort d'UN lintState — filtrer en amont couvre tout,
zéro fuite ; (3) le domaine severity = error|warning EXACTEMENT (infer) — le filtre
erreurs-seules est total ; (4) première pref PAR-SCRIPT ⇒ remove() doit nettoyer sa classe ;
(5) sub-seuil notés sans action : fenêtre fire-and-forget setPref sur reload IDB ultra-rapide
(auto-cicatrisant), pas de garde disposed sur relint/refreshInlays (pattern core établi,
aucun chemin réel). L'amendement post-sceau P6 (doc-pop z:550) a été RE-VALIDÉ par les rounds
P7 (dans le périmètre relu).
Plan d'origine (référence) :
- Les [Warn*]+lints de STYLE sont MASQUÉS jusqu'au 1er compile-green du script (flag
  `novice:<id>` au store, flippé à la 1re analyse ok=true), puis révélés. Les ERREURS
  passent toujours. Un toggle « tout montrer » dans le dock.
- TESTS : warnings masqués avant green, révélés après, persistant par script, erreurs
  jamais masquées.

**P8-ux-batch — ✅ COMPLET (3 sous-sceaux owner) : (a) `55fead1ab` · (0) `3f63265d8` ·
(b-e) `ab119b8ab`. ▶ NEXT = P9-mobile — ⏸ ATTENDRE le GO user (« termine P8, pause avant
P9 »).** Leçons P8(b-e) : (1) un contexte d'appel a DEUX vérités — le cadre call actif
(signature, skip des non-call voulu) ET l'« argument direct » (cc.direct = sommet de pile ;
les options syntaxiques comme les méta-clés l'exigent) ; (2) l'anti-dérive d'une liste
miroir d'un scellé : parser l'allowlist ANNONCÉE par le message d'erreur (échec toujours
bruyant, zéro export) ; (3) un `path: string[]` sans spans se peint par identNameSpan
SÉQUENTIEL depuis la FIN du mot-clé de tête (l'homonyme du mot-clé est immunisé). Leçons P8(0) : (1) la vérité au SITE d'émission
(stamp additif au point de passage unique err()) bat toute carte de spans reconstruite — MAIS
l'union avec un étage STRUCTUREL reste nécessaire pour les positions que l'infer ne voit
JAMAIS (l'événement de `on` est grammaire-first) ; (2) touche additive sur scellé : vérifier
ce que les GOLDENS projettent ({code,from} ici — un champ optionnel leur est invisible,
prouvé pas supposé) ; (3) amélioration collatérale assumée : les typos de TYPE ne reçoivent
plus de canvas-refs (jamais valides là) ; (4) ne JAMAIS insérer au milieu d'une MATRIX à
échantillons positionnels — appendre. Leçons P8a : (1) ★ un scanner à PILE parallèle d'un automate (cadres
d'appel vs frames de chaîne) doit TRONQUER PAR LONGUEUR MÉMORISÉE aux bornes (openInterp
mémorise, closeInterp = Min(len, mark), fermeurs = plancher mark+1) — le pop aveugle a donné
DEUX MAJOR (fantôme au \n ; trou undefined re-grandi → crash keystroke) ; (2) l'ORACLE
métamorphique contre le VRAI lexer (position par position sur corpus + générés semés) attrape
ce que les matrices manuelles ratent — mes indices calibrés étaient faux là où l'oracle avait
raison ; (3) la divergence-frappe \⏎ (coupe à chaque \n) est UN choix scellé H2 à réaffirmer
dans tout nouveau scanner — le miroir-lexer pur la violait ; (4) vérité lexer AVANT design :
`}` ne referme qu'au niveau de braces d'ENTRÉE (les records s'imbriquent dans les interps),
les quotes sont " ET ' (l'angle mort single-quote datait de H2).
- (0) **Did-you-mean contexte-aware** (décision owner 2026-07-17) : ne plus suggérer les
  host-refs CANVAS (`self`/`screen`/`hover`/`pane`…) hors d'un contexte canvas — remplace le
  choix contexte-aveugle documenté au sceau H1 (lang-service computeFixes, SCOPE_ROOTS).
  Détection : la position du diagnostic ∈ un bloc canvas (on/scene/tool/repr hooks) via les
  spans du program ; sinon filtrer HOST_REF_CANVAS_NAMES du scope.
- (a) **Interpolations** : `textContextAt`/`callContextAt` traitent l'INTÉRIEUR des `{…}`
  d'une chaîne comme du CODE (le lexer produit StrHead/StrMid/StrTail — scanner : dans une
  chaîne, un `{` non échappé ouvre une région code jusqu'au `}` — VÉRIFIER l'échappement
  `{{`? lire tokens.ts scanFrag pour la règle exacte AVANT [leçon 7]). Complétion+signature
  dedans ; suppression seulement dans les fragments TEXTE.
- (b) **Méta-clés input** : en contexte d'appel `input(...)` à argIndex ≥1, offrir
  `title:`/`group:`/`tooltip:`/`inline:` (type keyword, boost) — source = la grammaire
  MetaArg (liste FIXE, la graver + test anti-dérive vs grammar).
- (c) **Signature input(** : signatureAt synthétise une pseudo-signature
  `input(défaut, lo..hi?, méta…)` (cartes doc déjà là).
- (d) **Params de def non instanciés** : complétion dans un corps de def JAMAIS appelé —
  offrir les params du def englobant (AST program : DefStmt.params par span contenant pos),
  kind ⊤ honnête (pas de filtre UFCS).
- (e) **Sémantique clock-ref + PropPath** : peindre l'opérande ref d'horloge (locate
  indexOf après @, borné e.to) + segments PropPath (identNameSpan séquentiel depuis la tête
  set/tween) — fxe-field.
- TESTS : matrices dédiées par item + métamorphiques.

**P9-mobile — ✅ SEALED `cfef659e6` (R-E self + R-F agent CLEAN ; trail R-B 3 MINOR + R-D
2 MINOR ; amendement post-sceau `e660441e9` re-validé aux rounds P10). ▶ NEXT = P11-e2e-final
— GO owner requis (re-merge).** Leçons durables : (1) ★ GRID : les enfants gardent
min-width:auto=MAX-CONTENT — toute grille à contenu variable exige `minmax(0,1fr)` (la tête à
1084px/393, ✕ hors écran, flex-wrap JAMAIS déclenché — visible SEULEMENT à l'e2e device
réel, les sondes rects l'ont prouvé) ; (2) une barre de complétion mobile doit FILTRER par le
mot partiel (miroir CM6) — à boosts égaux la cible se noie hors-champ du strip ; (3) la
parité desktop⇄mobile se prouve par MIROIR de code (validFor byte-identique, overflow, garde
sélection) ; (4) l'ARIA se corrige en PAIRE conteneur+enfants (toolbar + buttons natifs — un
option hors listbox est invalide, même après « correction » du seul conteneur) ; (5)
reuseExistingServer peut resservir le serveur d'un AUTRE worktree sur :4570 (re-vécu par
R-F) — port dédié TOUJOURS.
Plan d'origine (référence) :
- Scrub ≠ pan : affordance dédiée (déjà chart-side ?) — pour L'ÉDITEUR : (a) barre de tokens
  kind-filtrée au-dessus du clavier virtuel (les candidats de completionsAt rendus en chips
  tapables) ; (b) signature-help ancrée à la barre ; (c) dock plein-écran sous breakpoint
  (CSS) ; (d) boutons tactiles ≥44px. Détection : pointer:coarse.
- TESTS : e2e projet mobile playwright (chromium-mobile existe ? VÉRIFIER playwright.config
  projects ; sinon viewport+touch émulés) — ouvrir, taper via la barre de tokens, ajouter.

**P10-multitab — ✅ SEALED `f5b7d901d` (revues 7 self + 8 agent CLEAN byte-identiques).**
Design final (la LOI du multi-onglets) :
- STORE : withLock(navigator.locks 'flux-editor-store', exclusif) sur les 6 écritures
  (create garde AUSSI seqLock local — repli sans locks) ; announce {type:'changed', id}
  POST-commit ssi wrote (no-op silencieux ; setCurrent/setPref verrouillés PAS annoncés ;
  jamais d'écho vers soi) ; onRemote/dispose ; validation des messages entrants.
  ★ AUTO-DÉTECTION WINDOW-ONLY ×2 — Node ≥ 25 expose BroadcastChannel ET navigator.locks
  GLOBAUX dont les handles gardent le process VIVANT (node --test ne sort jamais).
- SHELL — machine à états du CONFLIT (bandeau ≡ conflit) : garde persist (un tampon ≡
  lastPersisted n'écrit JAMAIS — le no-op du store compare à SON contenu, pas à ce que CE
  shell a synchronisé : l'écriture-fantôme clobberait un commit distant) ; autosave SUSPENDU
  pendant conflit (arm gaté !conflict + désarmement à l'ouverture du bandeau et dans
  reloadCurrent) ; le conflit se solde par un CHOIX — [Recharger], [Garder] (commit immédiat
  FORCÉ, écriture directe), ou tout geste qui QUITTE le script (switch <select>, [＋],
  « Repartir », close, dispose) = [Garder] IMPLICITE (le doc CM6 est remplacé : ne pas
  flusher perdrait les frappes — invariant n°1), soldé EN TÊTE d'openScript ; écho
  convergent auto-solde (lastPersisted sync) ; rejets KV absorbés PARTOUT (lastPersisted
  inchangé ⇒ retry naturel) ; a11y : role=status sur le SPAN de message, focus rendu à
  l'éditeur au masquage (triple-gardé) ; reloadCurrent JAMAIS via openScript (hijack-par-flush).
- ★★ RÈGLE ANTI-STALENESS BIDIRECTIONNELLE au [Recharger] (les 2 menaces prouvées,
  discriminées par le CONTENU au clic) : store frais ≡ doc local ⇒ le store a été clobbé par
  NOTRE écriture pré-suspension (micro-fenêtre) → l'OFFRE gelée (pendingRemote) gagne +
  ré-ancrage annoncé ; sinon ⇒ le store porte une écriture distante AU MOINS aussi fraîche
  que l'offre → le store FRAIS gagne, zéro ré-ancrage. Cause racine de la 2e menace : les
  connexions IndexedDB sont PAR ONGLET — l'annonce BroadcastChannel peut PRÉCÉDER la
  visibilité de l'écriture chez le récepteur (le load de handleRemote lit l'avant-dernière
  version, l'offre gèle un état PLUS VIEUX que le commit annoncé — prouvé en vrai
  navigateur). fresh null ⇒ return silencieux (jamais de résurrection d'un script supprimé).
- TESTS : 24 unit (16 shell twins + 8 store — fake locks FIFO + hub, memoryKV) TOUS oracles
  prouvés mordants par neutralisation (garde/suspension/pendingRemote/règle dans les DEUX
  directions) ; e2e 2 vraies pages (BC+IDB réels partagés) avec boucle de frappe anti-course
  (interval 80 ms < débounce analyse 120 ms : l'autosave, armé PAR l'analyse, ne peut pas
  tirer tant que la boucle vit).
- Trail des revues : r1 self (3 fixes) → r2 agent (2 MINOR + 1 NIT + ★MAJOR
  switch-pendant-conflit accidentel → [Garder] implicite RATIFIÉ `c92fbce4b`) → r3 self
  CLEAN → r4 agent (NIT course e2e → boucle de frappe `8617e83fd`) → r5 self CLEAN →
  r6 agent (★MAJOR offre gelée périmée → règle bidirectionnelle `f5b7d901d`) → r7 self +
  r8 agent CLEAN×2. + flaky cross-session M1 indentation DURCI (`a142f4f5e`).

**P11-e2e-final — ▶ EN COURS : moitié « worktree » FAITE, reste le re-merge (GO owner).**
- ✅ SWEEP REPO-WIDE des prédicats async FAIT (`b72cdb301`) : `page.waitForFunction(async
  () => …)` ne gate JAMAIS (Promise truthy au 1er poll, jamais awaitée — prouvé empiriquement
  pendant P10). 24 sites / 12 fichiers primés via `page.evaluate(async … await import)` +
  poll SYNC : chart-indicators ×8, arcade-manager ×10 (arcade-smoke ×8 + training-flip +
  lemmings), Sfx-après-reload ×3, intro-reveal, arcade-manager-registry, audio fixtures.
  Vérifié 127 tests verts (chart 60 + arcade/audio/training/goldens 67). Spec flux déjà
  propre (helpers primeAC/waitCompletionActive/acceptCompletionAtomic).
- ✅ EXTENSION SPEC FAITE : 7/8 de la liste étaient déjà couverts (sliders P1, formateur P3,
  palette P6, worker P5, interpolation P8a, cône P4, multitab P10) ; seul manquait NOVICE
  (P7) → e2e ajouté (`15b88da38`, oracle prouvé mordant par neutralisation warnsOn=true).
- ⚠ PORT e2e : `PORT_AUDIO_TESTS=4579` (le :4573 a été squatté par un serveur d'un autre
  worktree — classe zombie cross-worktree). Ne JAMAIS partager un port e2e entre worktrees.
- ▶ RESTE : gates finaux (spec flux tous projets + `npm run check` COMPLET + build) EN COURS,
  PUIS **RE-MERGE game-draft — ⏸ GO OWNER REQUIS** (recette §haut : fetch → merge origin
  dans flux-editor → gates → ff-only gaté arbre-propre MÊME invocation → push). Racheter les
  leçons 15-18. À la reprise : `origin/wyckoff-game-draft` était un ANCÊTRE de flux-editor
  (base commune = son tip) ⇒ re-merge = fast-forward propre TANT QUE game-draft ne bouge pas.

**P12-leçons-riches — compléter les leçons (demande owner 2026-07-17 ; GO owner 2026-07-18
« durant les revues P10, sceau = 2 passes de deep full review »).** Enrichir le système P6 :
figures, animations, « les autres possibilités » (leçons couvrant les capacités de
l'éditeur). Le gate anti-dérive golden/départ reste la loi.
- ✅ Étape 1 (`4b4666171`) : 3 nouvelles leçons « capacités » (periode-reglable → input()
  slider P1, avec facette `requiresInput` — input(…) est un NŒUD de grammaire
  {kind:'Input'}, PAS un Call : marche structurelle générique `hasNodeKind`, un grep
  textuel serait dupé par les commentaires ; croisement-marque → `requiresMark` ;
  tunnel-ema → séries high/low, bindings `up`/`down` — jamais d'abréviation cryptique,
  consigne owner) + module lesson-figures.ts (6 SVG procéduraux déterministes, registre
  par id de leçon, `figureParity()` = gate) + 14 tests (discrimination par l'AST :
  littéral ET commentaire → todo).
- ✅ Étape 2 (`be8cfbcb9` + fixes passe 2 `e64f7b738`) : conteneur
  figure dans le panneau .fxe-lesson (role="img" aria-label={label}, injection UNE fois
  par leçon — renderLesson tourne à chaque analyse, garder un lastFigId), CSS .fxe-fig-*
  (draw-in stroke-dasharray, pulse du point, pop du statut ✓ — TOUT gaté
  `prefers-reduced-motion: reduce`), tests shell (injection unique, a11y) + e2e (figure
  visible dans le panneau leçon).
- Sceau : 2 passes de deep full review ultrathink (self puis agent), fixes intégrés —
  pas de streak byte-identique exigé (directive owner).

### Rappels transverses (post-compaction — NE PAS re-découvrir)
- Gates par commit : `npm run typecheck` + `npm run test:flux` ; sceau = + `npm run check`
  complet + e2e flux. e2e : `lsof -ti :4570 | xargs kill` d'abord (zombie cross-worktree).
- jsdom pour CM6 : globals à poser = document/window/navigator/getComputedStyle/Range/
  MutationObserver/HTMLElement/Element/Node/Text/Window/Document/ShadowRoot/Selection/
  DOMRect/KeyboardEvent/PointerEvent/CustomEvent/Blob/URL (cf editor-shell.test.mjs:8-14).
- e2e importmap : bloc dans chart-flux-indicator.spec.mjs (~l.50) — tout nouveau paquet
  bare-specifier s'y ajoute (chemins dist réels ; crelt = /index.js, style-mod = /src/).
- node strip-types : PAS de param-properties TS ; probes toujours en STATEMENT VALIDE ;
  tests jamais de sleep fixe (waitFor prédicat) ; sondes de test = noms UNIQUES (r∈rsi).
- Politique fix-now + audit-différés après CHAQUE passe ; toute table name-keyed lue avec
  du texte user = null-proto + Array.isArray ; timers différés qui lisent un id live =
  flusher avant mutation ; adds multi-étapes externes = rollback.
- Les intégrations CM6 (activation complétion, timing dispatches) NE se prouvent QU'EN e2e.

## 5. Rules

- Sealed `src/flux/lang`/`display` modules: **additive-only** touches, each covered by a test
  (this phase: catalog surface exports for doc/completion in `infer.ts`; nothing else).
- Never re-litigate: CM6-not-Monaco; panel→IDE replacement; H3 params-in-overlay;
  no CRDT/co-editing (non-but); grammar/spec frozen.
- Chat FR · code comments FR (match `src/flux` idiom) · docs EN.
- Commit each step; stage only named files. `npm run typecheck && npm run test:flux` green per
  commit; full `check` + e2e before any seal claim.

## 6. Quick-resume (fresh session)

1. Read this file. `git -C <worktree>/flux-editor log --oneline | head` + `status`.
2. `npm install` if `node_modules` absent (lockfile gitignored; CM6 deps are in package.json).
3. Continue at the first unchecked milestone in §4; per-milestone notes live in the git log
   (one commit per step). e2e harness: `tests/chart/chart-flux-editor.spec.mjs` (importmap maps
   `@codemirror/*` + `@lezer/*` + `style-mod` + `w3c-keyname` + `crelt` to `/node_modules/...`).
